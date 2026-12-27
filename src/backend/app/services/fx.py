"""Daily USD quotes. Never send balances or account identifiers to the provider."""

import logging
from datetime import date, timedelta

import httpx
from pydantic import BaseModel, Field, PositiveFloat
from sqlalchemy.dialects.sqlite import insert

from app.models.fx import Rate
from app.models.snapshots import Maintenance
from app.services.books import today


class RateQuery(BaseModel):
    model_config = {"allow_inf_nan": False}
    code: str = Field(pattern="^[A-Z]{3}$")
    start: date = Field(ge=date(1900, 1, 1))
    legacy: dict[date, PositiveFloat] = Field(default_factory=dict, max_length=50000)
    cached_only: bool = False
    force: bool = False
    import_only: bool = False


def save(db, code, rows, legacy=False):
    if not rows:
        return
    stmt = insert(Rate)
    stmt = (
        stmt.on_conflict_do_nothing()
        if legacy
        else stmt.on_conflict_do_update(
            index_elements=["currency", "date"],
            set_={"rate": stmt.excluded.rate},
            where=Rate.rate != stmt.excluded.rate,
        )
    )
    db.execute(stmt, [dict(currency=code, date=d, rate=r) for d, r in rows.items()])
    db.commit()


def rates(db, q):
    end = today()
    save(db, q.code, {d: r for d, r in q.legacy.items() if d <= end}, True)
    if q.import_only and any(d > end for d in q.legacy):
        return {"rates": {}, "ok": False}
    if q.import_only or q.code == "USD":
        return {"rates": {}, "ok": True}
    rows = dict(db.query(Rate.date, Rate.rate).filter_by(currency=q.code).all())
    if q.cached_only:
        return {"rates": rows, "ok": bool(rows)}
    start = min(q.start, end)
    cursor = start - timedelta(days=7)
    if rows and min(rows) <= start and not q.force:
        if max(rows) >= end:
            return {"rates": rows, "ok": True}
        cursor = max(rows) - timedelta(days=7)
    try:
        while cursor <= end:
            last = min(cursor + timedelta(days=3650), end)
            response = httpx.get(
                "https://api.frankfurter.dev/v2/rates",
                params={
                    "base": "USD",
                    "quotes": q.code,
                    "from": cursor.isoformat(),
                    "to": last.isoformat(),
                },
                timeout=8,
            )
            response.raise_for_status()
            batch = {}
            for item in response.json():
                if item["base"] == "USD" and item["quote"] == q.code:
                    day = date.fromisoformat(item["date"])
                    value = float(item["rate"])
                    if cursor <= day <= last and 0 < value < float("inf"):
                        batch[day] = value
            save(db, q.code, batch)
            rows.update(batch)
            cursor = last + timedelta(days=1)
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        logging.warning("Using saved exchange rates for %s", q.code)
        return {"rates": rows, "ok": False}
    return {"rates": rows, "ok": bool(rows)}


def refresh_fx(db, currency="USD"):
    from app.local import CURRENT_USER_ID
    from app.services.dashboard import settings, snapshot
    from app.services.goal_tracking import targets

    state = db.get(Maintenance, 1)
    starts = {}
    accounts = snapshot(db, ledger_only=True)["accounts"]
    _, dashboard = settings(db)
    book = dashboard.get("northStar", {})
    first = min(
        [today() - timedelta(days=180)]
        + [date.fromisoformat(a["start"]) for a in accounts]
        + [date.fromisoformat(m + "-01") for m in book.get("months", {})]
    )
    if currency != "USD":
        # Desktop startup reads the cache before the background refresh finishes.
        # A contribution can predate the earliest remaining account.
        start = first
        for goal in targets(db, CURRENT_USER_ID):
            data = goal.tracking or {}
            for entry in data.get("entries", []):
                start = min(start, date.fromisoformat(entry["date"]))
            if data.get("fulfilled"):
                start = min(start, date.fromisoformat(data["fulfilled"]) - timedelta(days=180))
        starts[currency] = max(start, date(1900, 1, 1))
    for budget in list(book.get("months", {}).values()) + [
        template["budget"] for template in book.get("templates", [])
    ]:
        if budget["currency"] != "USD":
            starts[budget["currency"]] = first
    for a in accounts:
        code = a["currency"]
        if code != "USD":
            starts[code] = min(starts.get(code, today()), date.fromisoformat(a["start"]))
    for code, start in starts.items():
        rates(db, RateQuery(code=code, start=start, force=bool(state and state.missing_from)))
