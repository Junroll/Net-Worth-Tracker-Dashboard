"""Build dashboard projections from accounts and their holdings."""

import re
from collections import defaultdict
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select

from app.local import CURRENT_USER_ID
from app.models.account import Account, investment_type
from app.models.crypto import CryptoHistory
from app.models.equity import EquityHistory
from app.models.ledger import LedgerItem
from app.models.ledger import LedgerItemType as K
from app.models.market import MarketRefresh
from app.models.setting import UserSettings
from app.models.snapshots import Maintenance
from app.models.transaction import TradeType
from app.services import constellations, goal_tracking, planner
from app.services.books import history_for, today, trade_amount
from app.services.intraday import intraday, weekly
from app.services.portfolio import CASH, MARKETS, positions
from app.services.snapshots import history as cached_history
from app.services.tasks import rows as task_rows


def can_classify(t, item):
    return item.category in CASH and t.trade_type == TradeType.DEPOSIT and not t.link_id


TYPES = {
    K.CASH_SAVINGS: "Savings",
    K.CASH_CHECKING: "Checking",
    K.CREDIT_CARD: "Credit card",
    K.REAL_ESTATE: "Property",
    K.VEHICLE: "Vehicle",
    K.EQUITY: "Brokerage",
    K.CRYPTO: "Crypto",
}
SYMBOL = re.compile(r"[A-Z0-9^][A-Z0-9.=_^/-]{0,30}")


def quote_version(db):
    # Heartbeats append rows. Read both indexed high-water marks before the
    # snapshot so a concurrent commit can never be marked as already seen.
    equity, crypto, received, publication = db.execute(
        select(
            select(func.max(EquityHistory.id)).scalar_subquery(),
            select(func.max(CryptoHistory.id)).scalar_subquery(),
            select(func.max(MarketRefresh.received_us)).scalar_subquery(),
            select(Maintenance.publication).where(Maintenance.id == 1).scalar_subquery(),
        )
    ).one()
    return f"{today()}-{equity or 0}-{crypto or 0}-{publication or 0}-{received or 0}"


def settings(db):
    row = db.query(UserSettings).filter_by(user_id=CURRENT_USER_ID).first()
    return row, dict((row.config if row else {}).get("dashboard", {}))


def save_settings(db, row, state):
    if row is None:
        row = UserSettings(user_id=CURRENT_USER_ID, config={})
        db.add(row)
    # Retire the former view switcher on the next normal write.
    preferences = state.get("preferences")
    if isinstance(preferences, dict):
        remaining = {k: v for k, v in preferences.items() if k not in ("bubbles", "pinned")}
        if remaining:
            state["preferences"] = remaining
        else:
            state.pop("preferences", None)
    row.config = {**row.config, "dashboard": state}


def groups(db):
    """Preserve public keys used by saved goal links and bucket allocations."""
    accounts = {}
    items = {}
    grouped = defaultdict(list)
    for item in db.query(LedgerItem).filter_by(user_id=CURRENT_USER_ID).order_by(LedgerItem.id):
        grouped[item.account_id].append(item)
    rows = db.query(Account).filter_by(user_id=CURRENT_USER_ID).order_by(Account.id)

    # Portfolio keys predate single-balance accounts. Keep the existing order
    # so account indices in events and saved dashboard selections remain stable.
    def display_order(account):
        entries = grouped[account.id]
        if account.portfolio or not entries:
            return (0, account.id)
        return (1, entries[0].id)

    for account in sorted(rows, key=display_order):
        holdings = grouped.pop(account.id, [])
        if not account.portfolio and len(holdings) != 1:
            raise ValueError("Expected one balance for a single-holding account")
        key = f"a{account.id}" if account.portfolio else f"i{holdings[0].id}"
        accounts[key] = account
        items[key] = holdings
    if grouped:
        raise ValueError("Missing account for holding")
    return accounts, items


def stamp(x):
    return x.date().isoformat() if x else str(today())


def quote_series(db, kind, tickers):
    model = MARKETS[kind]
    # Select the last observation per UTC day, including the preceding close.
    rank = (
        func.row_number()
        .over(
            partition_by=(model.ticker, func.date(model.date)),
            order_by=((model.interval == "1d").desc(), model.date.desc(), model.id.desc()),
        )
        .label("rank")
    )
    q = (
        db.query(model.ticker, model.date, model.close_price, rank)
        .filter(model.ticker.in_(tickers), model.date >= today() - timedelta(days=5510))
        .subquery()
    )
    return db.query(q.c.ticker, q.c.date, q.c.close_price).filter(q.c.rank == 1).order_by(q.c.date)


def snapshot(db, *, ledger_only=False):
    _, state = settings(db)
    parents, groups_by_key = groups(db)
    all_items = [i for group in groups_by_key.values() for i in group]
    histories = history_for(db, [i.id for i in all_items])
    pos = {p.item.id: p for p in positions(db, all_items, histories)}
    accounts = []
    events = []
    quotes = {}
    prices = defaultdict(list)
    symbols = defaultdict(set)
    validated_symbols = {}
    ids = {}
    links = defaultdict(list)
    txs = []
    # Use the same rows as live valuation. Daily chart bars can be stamped at midnight.
    latest = max((p.quoted_at for p in pos.values() if p.quoted_at is not None), default=None)
    institutions = {}
    for key, items in groups_by_key.items():
        main = parents[key]
        meta = state.get(key, {})
        attrs = (items[0].attributes or {}) if items else {}
        markets = [i for i in items if i.category in MARKETS]
        kind = (
            markets[0].category if markets else (K.EQUITY if main.portfolio else items[0].category)
        )
        typ = main.account_type or TYPES.get(
            kind, "Loan" if items and items[0].is_liability else "Other asset"
        )
        bank = main.bank if main.bank is not None else attrs.get("institution") or ""
        bank = " ".join(bank.split())
        idx = len(accounts)
        a = dict(
            id=idx,
            key=key,
            name=main.name,
            currency=attrs.get("currency", "USD"),
            type=investment_type(typ) if main.portfolio else typ,
            customLabel=meta.get("customLabel", ""),
            bank=institutions.setdefault(bank.casefold(), bank),
            apy=attrs.get("apy") or 0,
            apyHistory=meta.get("apyHistory", {}),
            undatedApy=meta.get("undatedApy"),
            start=meta.get("start", stamp(main.created_at)),
            checked=meta.get("checked", stamp((main if main.portfolio else items[0]).updated_at)),
            visible=meta.get("visible", True),
            include=meta.get("include", True),
            closed=meta.get("closed"),
            remind=meta.get("remind", 90 if markets else 30),
            stocks={},
            opening=0,
            marks=[],
        )
        if "buckets" in meta:
            a["buckets"] = meta["buckets"]
        accounts.append(a)
        for item in items:
            ids[item.id] = idx
            at = item.attributes or {}
            rows = histories.get(item.id, [])
            opened = str(at.get("date_purchased") or stamp(item.created_at))[:10]
            a["start"] = min(a["start"], opened, rows[0].date.isoformat() if rows else opened)
            p = pos[item.id]
            if item.category in MARKETS:
                s = str(at.get("ticker") or "").upper()
                if not SYMBOL.fullmatch(s):
                    s = f"ITEM-{item.id}"
                validated_symbols[item.id] = s
                symbols[item.category].add(s)
                quotes[s] = p.price if p.price is not None else item.current_price
                if not rows and p.quantity:
                    a["marks"].append(
                        dict(
                            date=opened,
                            symbol=s,
                            units=p.quantity,
                            price=float(at.get("purchase_price") or quotes[s]),
                        )
                    )
                elif not rows and p.value:
                    a["marks"].append(dict(date=opened, amount=p.value))
            elif item.category not in CASH or not rows:
                a["marks"].append(dict(date=opened, amount=at.get("lumen_opening", item.value)))
            for event in at.get("lumen_events", []):
                events.append({**event, "id": idx})
            for t in rows:
                txs.append((t, item))
                if t.link_id:
                    links[t.link_id].append(t)
    for t, item in sorted(txs, key=lambda pair: pair[0].id):
        desc = state.get("tx" + str(t.id), {})
        if desc.get("hidden"):
            continue
        other = next((x for x in links[t.link_id] if x.id != t.id), None) if t.link_id else None
        market = item.category in MARKETS
        if other and not market and other.trade_type.value in ("BUY", "SELL", "WITHDRAW"):
            continue
        e = dict(
            id=ids[item.id],
            key=f"t{t.id}",
            canClassify=can_classify(t, item),
            date=str(t.date),
            type=desc.get("type", t.trade_type.value.title()),
            amount=float(trade_amount(t.shares, t.price)),
            note=desc.get("note", ""),
            source=desc.get("source", ""),
        )
        if desc.get("orbitId"):
            e.update(recurring=True, orbitId=desc["orbitId"])
        if desc.get("parts"):
            e["parts"] = desc["parts"]
        if market:
            e.update(
                symbol=validated_symbols[item.id],
                price=float(t.price),
                units=float(t.shares),
            )
        if other:
            if ids[other.ledger_item_id] == e["id"]:
                e["internal"] = True
            else:
                e["other"] = ids[other.ledger_item_id]
            if not market:
                e["type"] = "Transfer"
                e["received"] = float(trade_amount(other.shares, other.price))
                incoming = state.get(f"tx{other.id}", {})
                if incoming.get("parts"):
                    e["otherParts"] = incoming["parts"]
        events.append(e)
    for e in events:
        if "funding" in e and e["funding"] in ids:
            e["other"] = ids[e["funding"]]
    if ledger_only:
        return dict(accounts=accounts, events=events)
    windows = {}
    refreshed = {}
    now = datetime.now(UTC)
    for kind, tickers in symbols.items():
        key = "crypto" if kind == K.CRYPTO else "investments"
        windows[key] = intraday(db, kind, tickers, now)
        refreshed[key] = {
            symbol: micros // 1000
            for symbol, micros in db.execute(
                select(MarketRefresh.ticker, MarketRefresh.received_us).where(
                    MarketRefresh.kind == kind.value, MarketRefresh.ticker.in_(tickers)
                )
            )
        }
        windows["cryptoWeek" if kind == K.CRYPTO else "investmentsWeek"] = weekly(
            db, kind, tickers, now
        )
        for s, dt, price in quote_series(db, kind, tickers):
            prices[s].append([stamp(dt), price])
    goals = goal_tracking.rows(db, CURRENT_USER_ID, groups_by_key)
    from app.services.income_schedules import schedules, serialize

    tasks = list(task_rows(db, groups_by_key))
    return dict(
        accounts=accounts,
        events=events,
        quotes=quotes,
        prices=prices,
        windows=windows,
        refreshed=refreshed,
        historyCache=cached_history(db),
        goals=goals,
        planner=planner.read(state),
        constellations=constellations.snapshot(db, CURRENT_USER_ID),
        tasks=tasks,
        orbits=[serialize(r) for r in schedules(db)],
        latest=latest.isoformat() + "Z" if latest else None,
        today=str(today()),
    )
