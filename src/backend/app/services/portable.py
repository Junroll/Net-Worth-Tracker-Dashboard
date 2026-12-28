"""Offline, single-owner snapshot format. No remote transport or merge policy.

Only restore trusted snapshots into a fresh database. Record order preserves the
tie-breaker for same-day transactions even when SQLite assigns different IDs.
"""

import json
import re
from copy import deepcopy
from uuid import uuid4

from app.local import CURRENT_USER_ID
from app.schemas.setting import Preferences
from app.services.change_tracking import ENTITIES
from app.storage import Base

VERSION = 2
REFERENCES = {
    "transactions": {"ledger_item_id": "holdings"},
    "goals": {"linked_item_id": "holdings"},
    "holdings": {"account_id": "accounts"},
    "scheduled_tasks": {"asset_id": "holdings"},
}
DOCUMENTS = {
    "scheduled_tasks": "details",
    "holdings": "attributes",
    "goals": "tracking",
    "constellation_maps": "data",
    "user_settings": "config",
}
PREFIXES = {"a": "accounts", "i": "holdings", "tx": "transactions"}


def fields(entity):
    # Never include credentials, retired columns or device-local owner keys.
    return [
        column.name
        for column in Base.metadata.tables[entity].columns
        if column.name not in ("id", "user_id")
    ]


def mapped(data, table, lookup, *, exporting):
    """Translate both SQL foreign keys and references embedded in JSON."""

    def ref(entity, key):
        try:
            return lookup[entity, key]
        except KeyError as exc:
            raise ValueError(f"Missing reference to {entity}") from exc

    def tag(value):
        match = re.fullmatch(r"(tx|a|i)([0-9a-f]+)(:[0-9]+)?", value)
        if not match:
            raise ValueError("Invalid dashboard reference")
        prefix, key, suffix = match.groups()
        if exporting:
            key = int(key)
        return prefix + str(ref(PREFIXES[prefix], key)) + (suffix or "")

    for column, target in REFERENCES.get(table, {}).items():
        if data[column] is not None:
            data[column] = ref(target, data[column])
    if table == "scheduled_tasks":
        details = data.setdefault("details", None)
        for key in ("account", "other"):
            if details and details.get(key):
                details[key] = tag(details[key])
    elif table == "holdings":
        attrs = data["attributes"] or {}
        for event in attrs.get("lumen_events", []):
            if "cashTx" in event:
                event["cashTx"] = ref("transactions", event["cashTx"])
                event["funding"] = ref("holdings", event["funding"])
    elif table == "goals" and "links" in (data["tracking"] or {}):
        data["tracking"]["links"] = [tag(link) for link in data["tracking"]["links"]]
    elif table == "constellation_maps":
        for node in data["data"].get("nodes", []):
            if node.get("goalId") is not None:
                node["goalId"] = ref("goals", node["goalId"])
    elif table == "user_settings":
        config = data["config"]
        data["config"] = {k: v for k, v in config.items() if k in Preferences.model_fields}
        if "dashboard" in config:
            data["config"]["dashboard"] = {
                (k if k == "northStar" else tag(k)): v
                for k, v in config["dashboard"].items()
                if k != "preferences"
            }
    return data


def export_snapshot(db):
    """Read one consistent SQLite snapshot without advancing any acknowledgments."""
    if db.in_transaction:
        raise ValueError("Use a dedicated connection")
    with db:
        db.execute("BEGIN")
        records = db.execute(
            "SELECT entity,local_id,record_id,revision,deleted FROM lumen_records "
            "ORDER BY entity,deleted,CASE WHEN deleted=0 THEN local_id END,record_id"
        ).fetchall()
        lookup = {(table, key): uid for table, key, uid, _, deleted in records if not deleted}
        result = []
        for table, key in ENTITIES.items():
            cols = fields(table)
            doc = DOCUMENTS.get(table)
            if (
                "user_id" in Base.metadata.tables[table].columns
                and db.execute(
                    f"SELECT 1 FROM {table} WHERE user_id IS NOT ? LIMIT 1", (CURRENT_USER_ID,)
                ).fetchone()
            ):
                raise ValueError("Snapshot requires a single local owner")
            rows = {}
            for raw in db.execute(f"SELECT {key},{','.join(cols)} FROM {table} ORDER BY {key}"):
                data = dict(zip(cols, raw[1:], strict=True))
                if doc and data[doc] is not None:
                    data[doc] = json.loads(data[doc])
                rows[raw[0]] = mapped(data, table, lookup, exporting=True)
            for entity, local_id, uid, revision, deleted in records:
                if entity != table:
                    continue
                entry = {"entity": entity, "id": uid, "revision": revision}
                if not deleted:
                    if local_id not in rows:
                        raise ValueError("Missing tracked record")
                    entry["data"] = rows.pop(local_id)
                result.append(entry)
            if rows:
                raise ValueError("Untracked local records")
        for entity, _, uid, revision, deleted in records:
            if entity == "goal_tracking" and deleted:
                result.append({"entity": entity, "id": uid, "revision": revision})
        if len(records) != len(result):
            raise ValueError("Unknown tracked entity")
        return {
            "version": VERSION,
            "records": result,
            "fx": [
                list(r)
                for r in db.execute(
                    "SELECT currency,date,rate FROM exchange_rate_history ORDER BY currency,date"
                )
            ],
        }


def upgrade_v1(snapshot):
    """Translate alpha.4 offline data before assigning any local integer keys."""
    records = deepcopy(snapshot["records"])
    goals = {}
    dashboard = {}
    for record in records:
        data = record.get("data")
        if data is None:
            continue
        if record["entity"] == "user_settings":
            dashboard = data["config"].get("dashboard", {})
        elif record["entity"] == "goals":
            goals[record["id"]] = data
            data.update(tracking=None, revision=1)

    def account(tag, data, portfolio):
        meta = dashboard.get(tag, {})
        data.update(
            portfolio=int(portfolio),
            account_type=meta.pop("type", None),
            bank=meta.pop("bank", None),
        )

    new_accounts = []
    for record in records:
        if record["entity"] == "ledger_items":
            record["entity"] = "holdings"
        if "data" not in record:
            continue
        data = record["data"]
        if record["entity"] == "accounts":
            account("a" + record["id"], data, True)
        elif record["entity"] == "holdings":
            parent = (data["attributes"] or {}).pop("account_id", None)
            if parent is None:
                parent = uuid4().hex
                row = {k: data[k] for k in ("name", "created_at", "updated_at")}
                account("i" + record["id"], row, False)
                new_accounts.append(
                    {"entity": "accounts", "id": parent, "revision": 1, "data": row}
                )
            data["account_id"] = parent
        elif record["entity"] == "goal_tracking":
            goal = goals.get(data["goal_id"])
            if goal is None or goal["tracking"] is not None:
                raise ValueError("Missing or duplicate goal for tracking data")
            goal.update(tracking=data["data"], revision=data["revision"])
            del record["data"]
            record["revision"] += 1
    return {"version": VERSION, "records": records + new_accounts}


def restore_snapshot(db, snapshot):
    """Rekey an entire trusted snapshot atomically. Never overwrite local changes."""
    legacy = snapshot["version"] == 1
    if legacy:
        snapshot = upgrade_v1(snapshot)
    if db.in_transaction or snapshot["version"] != VERSION:
        raise ValueError("Use a dedicated connection and a supported snapshot")
    with db:
        db.execute("BEGIN IMMEDIATE")
        if any(
            db.execute(f"SELECT 1 FROM {t} LIMIT 1").fetchone()
            for t in (*ENTITIES, "lumen_records", "users", "alerts")
        ):
            raise ValueError("Restore requires an empty database")
        records = snapshot["records"]
        by_entity = {entity: [] for entity in ENTITIES}
        seen = set()
        for record in records:
            uid = record["id"]
            if not re.fullmatch("[0-9a-f]{32}", uid) or uid in seen or record["revision"] < 1:
                raise ValueError("Invalid identity or revision")
            seen.add(uid)
            if record["entity"] == "goal_tracking" and "data" not in record:
                db.execute(
                    """INSERT INTO lumen_records(record_id,entity,revision,deleted,local_id)
                    VALUES(?, 'goal_tracking', ?, 1, ?)""",
                    (uid, record["revision"], -len(seen)),
                )
                continue
            if record["entity"] not in by_entity:
                raise ValueError("Unknown snapshot entity")
            by_entity[record["entity"]].append(record)
        lookup = {}
        for table, entries in by_entity.items():
            for i, entry in enumerate(entries, 1):
                if "data" not in entry:
                    continue
                if table == "constellation_maps":
                    i = CURRENT_USER_ID
                lookup[table, entry["id"]] = i
        db.execute("INSERT INTO users(id) VALUES(?)", (CURRENT_USER_ID,))
        for table, entries in by_entity.items():
            key = ENTITIES[table]
            cols = fields(table)
            for index, entry in enumerate(entries, 1):
                uid = entry["id"]
                if "data" not in entry:
                    db.execute(
                        """INSERT INTO lumen_records(record_id,entity,revision,deleted,local_id)
                        VALUES(?,?,?,1,?)""",
                        (uid, table, entry["revision"], -index),
                    )
                    continue
                data = mapped(deepcopy(entry["data"]), table, lookup, exporting=False)
                if set(data) != set(cols):
                    raise ValueError("Unexpected snapshot columns")
                local_id = lookup[table, uid]
                data[key] = local_id
                if "user_id" in Base.metadata.tables[table].columns:
                    data["user_id"] = CURRENT_USER_ID
                doc = DOCUMENTS.get(table)
                if doc and data[doc] is not None:
                    data[doc] = json.dumps(data[doc], allow_nan=False)
                db.execute(
                    f"INSERT INTO {table} ({','.join(data)}) "
                    f"VALUES ({','.join('?' for _ in data)})",
                    tuple(data.values()),
                )
                changed = db.execute(
                    """UPDATE lumen_records SET record_id=?,revision=?
                    WHERE entity=? AND local_id=? AND deleted=0""",
                    (uid, entry["revision"], table, local_id),
                )
                if changed.rowcount != 1:
                    raise ValueError("Missing record tracking")
        for code, day, rate in snapshot.get("fx", []):
            from datetime import date

            if (
                not re.fullmatch("[A-Z]{3}", code)
                or not 0 < rate < float("inf")
                or date.fromisoformat(day).isoformat() != day
            ):
                raise ValueError("Invalid exchange rate")
            db.execute("INSERT INTO exchange_rate_history VALUES(?,?,?)", (code, day, rate))
        from app.migrations.classification import classify
        from app.migrations.validation import validate

        # An alpha.4 single gets its new parent during the portable conversion.
        # Finish its former first-open classification in the same transaction.
        if legacy:
            classify(db)
        validate(db)
