"""Frozen v1 classification. Later rules must leave this transform unchanged."""

LEGACY_INVESTMENT_TYPES = {
    "IRA": "Retirement",
    "Traditional IRA": "Retirement",
    "Roth IRA": "Retirement",
    "401(k)": "Retirement",
    "401k": "Retirement",
    "Roth 401(k)": "Retirement",
    "Roth 401k": "Retirement",
    "529 Plan": "Education",
}


def investment_type(value):
    return LEGACY_INVESTMENT_TYPES.get(value, value)


def inferred_type(name, portfolio, category, liability=False):
    import re

    if portfolio:
        if re.search(r"\b(ira|401\(?k\)?|retirement|pension)\b", name or "", re.I):
            return "Retirement"
        if re.search(r"\b529\b", name or ""):
            return "Education"
        return (
            "Crypto"
            if category == "CRYPTO" or (not category and name.lower() == "crypto")
            else "Brokerage"
        )
    return {
        "CASH_CHECKING": "Checking",
        "CASH_SAVINGS": "Savings",
        "CREDIT_CARD": "Credit card",
        "REAL_ESTATE": "Property",
        "VEHICLE": "Vehicle",
        "CRYPTO": "Crypto",
        "EQUITY": "Brokerage",
    }.get(category, "Loan" if liability else "Other asset")


def planned(db):
    changes = {}
    for key, name, portfolio, current, category, liability in db.execute("""
        SELECT a.id,a.name,a.portfolio,a.account_type,h.category,h.is_liability
        FROM accounts a LEFT JOIN holdings h ON h.id=(
            SELECT id FROM holdings WHERE account_id=a.id
            ORDER BY category IN ('CRYPTO','EQUITY') DESC,id LIMIT 1)
        ORDER BY a.id"""):
        if not (current or "").strip(" "):
            changes[key] = inferred_type(name, portfolio, category, liability)
        elif portfolio and current in LEGACY_INVESTMENT_TYPES:
            changes[key] = investment_type(current)
    return changes


def classify(db):
    db.executemany(
        "UPDATE accounts SET account_type=? WHERE id=?",
        [(value, key) for key, value in planned(db).items()],
    )
