def get_annual_rate(item: dict) -> float:
    attrs = item.get("attributes", {})
    rate = float(attrs.get("interest_rate", 0) or attrs.get("interest_rate_apr", 0) or 0)
    return rate / 100.0

def get_monthly_payment(item: dict) -> float:
    return float(item.get("attributes", {}).get("monthly_payment", 0) or 0)

def _run_paydown(liabilities: list[dict], strategy: str, extra_payment: float):
    # Deep clone and sort
    debts = [
        {
            "id": item.get("id"),
            "name": item.get("name"),
            "balance": float(item.get("value", 0) or item.get("current_value", 0) or 0),
            "annualRate": get_annual_rate(item),
            "minPayment": get_monthly_payment(item),
        }
        for item in liabilities
        if float(item.get("value", 0) or item.get("current_value", 0) or 0) > 0
    ]

    if strategy.upper() == 'SNOWBALL':
        debts.sort(key=lambda d: d["balance"])
    else:
        debts.sort(key=lambda d: d["annualRate"], reverse=True)

    # The total fixed monthly budget is the sum of ALL original minimum payments
    # plus the user's extra slider value.
    total_monthly_budget = sum(d["minPayment"] for d in debts) + extra_payment
    max_months = 600

    snapshots = []
    total_interest = 0.0
    month = 0

    initial_total = sum(d["balance"] for d in debts)
    snapshots.append({
        "month": month,
        "totalBalance": initial_total,
        "debts": [{"name": d["name"], "balance": d["balance"]} for d in debts]
    })

    while any(d["balance"] > 0 for d in debts) and month < max_months:
        month += 1
        budget = total_monthly_budget

        # 1. Accrue interest
        for debt in debts:
            if debt["balance"] <= 0:
                continue
            interest = debt["balance"] * (debt["annualRate"] / 12)
            debt["balance"] += interest
            total_interest += interest

        # 2. Apply minimum payments
        for debt in debts:
            if debt["balance"] <= 0:
                continue
            payment = min(debt["minPayment"], debt["balance"])
            debt["balance"] -= payment
            budget -= payment
            if debt["balance"] <= 0:
                debt["balance"] = 0

        # 3. Apply remaining budget to priority target
        for debt in debts:
            if debt["balance"] <= 0 or budget <= 0:
                continue
            payment = min(budget, debt["balance"])
            debt["balance"] -= payment
            budget -= payment
            if debt["balance"] <= 0:
                debt["balance"] = 0

        total_balance = sum(max(0, d["balance"]) for d in debts)
        snapshots.append({
            "month": month,
            "totalBalance": round(total_balance, 2),
            "debts": [{"name": d["name"], "balance": round(max(0, d["balance"]), 2)} for d in debts]
        })

        if total_balance <= 0.01:
            break

    return {"snapshots": snapshots, "totalInterest": round(total_interest, 2), "months": month}

def calculate_debt_paydown(liabilities: list[dict], strategy: str, extra_payment: float = 0.0):
    if not liabilities:
        return {
            "snapshots": [],
            "summary": {"totalInterestPaid": 0, "totalInterestBaseline": 0, "monthsToPayoff": 0, "baselineMonths": 0}
        }

    baseline = _run_paydown(liabilities, strategy, 0)
    actual = _run_paydown(liabilities, strategy, extra_payment)

    return {
        "snapshots": actual["snapshots"],
        "summary": {
            "totalInterestPaid": actual["totalInterest"],
            "totalInterestBaseline": baseline["totalInterest"],
            "monthsToPayoff": actual["months"],
            "baselineMonths": baseline["months"],
        }
    }