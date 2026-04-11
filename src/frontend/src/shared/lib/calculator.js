/**
 * Financial Calculation Engine
 * Pure functions for client-side debt paydown and wealth trajectory projections.
 * Designed for zero-latency consumption via React useMemo.
 */

const MAX_MONTHS = 600; // 50 year safety cap

/**
 * Normalizes the interest rate field from different liability types.
 * Mortgage uses `interest_rate`, Credit Card uses `interest_rate_apr`.
 * Returns annual rate as a decimal (e.g., 0.05 for 5%).
 */
function getAnnualRate(item) {
  const attrs = item.attributes || {};
  const rate = parseFloat(attrs.interest_rate) || parseFloat(attrs.interest_rate_apr) || 0;
  return rate / 100;
}

/**
 * Gets the minimum monthly payment for a liability.
 * Falls back to 0 if not specified.
 */
function getMonthlyPayment(item) {
  return parseFloat(item.attributes?.monthly_payment) || 0;
}

/**
 * Calculates the debt paydown forecast using Snowball or Avalanche strategy.
 *
 * @param {Array} liabilities - Array of ledger liability items.
 *   Each must have: { id, name, value (balance), attributes: { interest_rate|interest_rate_apr, monthly_payment } }
 * @param {'SNOWBALL'|'AVALANCHE'} strategy
 * @param {number} extraPayment - Additional monthly payment amount.
 * @returns {{ snapshots: Array, summary: { totalInterestPaid: number, totalInterestBaseline: number, monthsToPayoff: number, baselineMonths: number } }}
 */
export function calculateDebtPaydown(liabilities, strategy, extraPayment) {
  if (!liabilities || liabilities.length === 0) {
    return { snapshots: [], summary: { totalInterestPaid: 0, totalInterestBaseline: 0, monthsToPayoff: 0, baselineMonths: 0 } };
  }

  // Run baseline (no extra payment) and actual scenario
  const baseline = _runPaydown(liabilities, 'AVALANCHE', 0);
  const actual = _runPaydown(liabilities, strategy, extraPayment);

  return {
    snapshots: actual.snapshots,
    summary: {
      totalInterestPaid: actual.totalInterest,
      totalInterestBaseline: baseline.totalInterest,
      monthsToPayoff: actual.months,
      baselineMonths: baseline.months,
    },
  };
}

function _runPaydown(liabilities, strategy, extraPayment) {
  // Deep clone and sort
  let debts = liabilities
    .filter(item => (item.value || item.current_value || 0) > 0)
    .map(item => ({
      id: item.id,
      name: item.name,
      balance: item.value || item.current_value || 0,
      annualRate: getAnnualRate(item),
      minPayment: getMonthlyPayment(item),
    }));

  if (strategy === 'SNOWBALL') {
    debts.sort((a, b) => a.balance - b.balance);
  } else {
    debts.sort((a, b) => b.annualRate - a.annualRate);
  }

  // The total fixed monthly budget is the sum of ALL original minimum payments
  // plus the user's extra slider value. When a debt is paid off, its minimum
  // frees up automatically because it stays in the budget pool.
  const totalMonthlyBudget = debts.reduce((s, d) => s + d.minPayment, 0) + extraPayment;

  const snapshots = [];
  let totalInterest = 0;
  let month = 0;

  const initialTotal = debts.reduce((s, d) => s + d.balance, 0);
  snapshots.push({ month, totalBalance: initialTotal, debts: debts.map(d => ({ name: d.name, balance: d.balance })) });

  while (debts.some(d => d.balance > 0) && month < MAX_MONTHS) {
    month++;
    let budget = totalMonthlyBudget;

    // 1. Accrue interest on all active debts
    for (const debt of debts) {
      if (debt.balance <= 0) continue;
      const interest = debt.balance * (debt.annualRate / 12);
      debt.balance += interest;
      totalInterest += interest;
    }

    // 2. Apply minimum payments to all active debts (non-negotiable)
    for (const debt of debts) {
      if (debt.balance <= 0) continue;
      const payment = Math.min(debt.minPayment, debt.balance);
      debt.balance -= payment;
      budget -= payment;
      if (debt.balance <= 0) debt.balance = 0;
    }

    // 3. Apply remaining budget to the priority target (cascade)
    //    This is where Snowball vs Avalanche differs — the sort order
    //    determines which debt gets the surplus first.
    for (const debt of debts) {
      if (debt.balance <= 0 || budget <= 0) continue;
      const payment = Math.min(budget, debt.balance);
      debt.balance -= payment;
      budget -= payment;
      if (debt.balance <= 0) debt.balance = 0;
    }

    const totalBalance = debts.reduce((s, d) => s + Math.max(0, d.balance), 0);
    snapshots.push({
      month,
      totalBalance: Math.round(totalBalance * 100) / 100,
      debts: debts.map(d => ({ name: d.name, balance: Math.round(Math.max(0, d.balance) * 100) / 100 })),
    });

    if (totalBalance <= 0.01) break;
  }

  return { snapshots, totalInterest: Math.round(totalInterest * 100) / 100, months: month };
}


/**
 * Calculates the wealth trajectory (asset growth + debt shrinkage) over time.
 *
 * @param {Array} assets - Array of asset ledger items.
 * @param {Array} liabilities - Array of liability ledger items.
 * @param {object} params
 * @param {number} params.expectedMarketReturn - Annual return % for market assets (e.g., 7 for 7%).
 * @param {number} params.monthlyContribution - Monthly new investment amount.
 * @param {number} params.extraDebtPayment - Extra monthly debt payment.
 * @param {'SNOWBALL'|'AVALANCHE'} params.strategy - Debt payoff strategy.
 * @param {number} params.projectionYears - Number of years to project.
 * @param {boolean} params.adjustForInflation - Whether to deduct inflation from returns.
 * @param {number} [params.inflationRate=3.0] - Assumed annual inflation rate %.
 * @returns {{ snapshots: Array<{ month, assets, liabilities, netWorth }>, missingRateItems: Array<string> }}
 */
export function calculateWealthTrajectory(assets, liabilities, params) {
  const {
    expectedMarketReturn = 7,
    monthlyContribution = 0,
    extraDebtPayment = 0,
    strategy = 'AVALANCHE',
    projectionYears = 10,
    adjustForInflation = false,
    inflationRate = 3.0,
  } = params;

  const totalMonths = projectionYears * 12;
  const missingRateItems = [];

  // Effective annual market return
  const inflationDeduction = adjustForInflation ? inflationRate : 0;
  const effectiveMarketReturn = (expectedMarketReturn - inflationDeduction) / 100;
  const monthlyMarketReturn = effectiveMarketReturn / 12;

  // Categorize assets
  let fixedAssetTotal = 0; // Real Estate, Vehicle, Custom Assets — no growth modeled
  let cashTotal = 0;
  let cashMonthlyRate = 0;
  let marketTotal = 0; // Equities + Crypto

  for (const item of (assets || [])) {
    const val = item.value || item.current_value || 0;
    const cat = item.category;

    if (cat === 'EQUITY' || cat === 'CRYPTO') {
      marketTotal += val;
    } else if (cat === 'CASH_CHECKING' || cat === 'CASH_SAVINGS') {
      cashTotal += val;
      const apy = parseFloat(item.attributes?.apy) || 0;
      if (apy === 0 && val > 0) {
        missingRateItems.push(item.name);
      }
      // Weighted contribution to blended cash rate
      const effectiveApy = adjustForInflation ? Math.max(0, apy - inflationRate) : apy;
      cashMonthlyRate += (val > 0 ? (effectiveApy / 100 / 12) * val : 0);
    } else {
      fixedAssetTotal += val;
    }
  }

  // Compute weighted average monthly cash rate
  const avgCashMonthlyRate = cashTotal > 0 ? cashMonthlyRate / cashTotal : 0;

  // Run debt paydown simulation to get month-by-month liability totals
  const debtResult = _runPaydown(liabilities || [], strategy, extraDebtPayment);
  const debtSnapshots = debtResult.snapshots;

  const snapshots = [];

  let currentMarket = marketTotal;
  let currentCash = cashTotal;

  for (let m = 0; m <= totalMonths; m++) {
    // Liability balance at this month
    const debtSnap = m < debtSnapshots.length ? debtSnapshots[m] : debtSnapshots[debtSnapshots.length - 1];
    const liabBalance = debtSnap ? debtSnap.totalBalance : 0;

    const totalAssets = currentMarket + currentCash + fixedAssetTotal;
    const netWorth = totalAssets - liabBalance;

    snapshots.push({
      month: m,
      year: Math.floor(m / 12),
      assets: Math.round(totalAssets * 100) / 100,
      marketAssets: Math.round(currentMarket * 100) / 100,
      cashAssets: Math.round(currentCash * 100) / 100,
      fixedAssets: Math.round(fixedAssetTotal * 100) / 100,
      liabilities: Math.round(liabBalance * 100) / 100,
      netWorth: Math.round(netWorth * 100) / 100,
    });

    // Grow for next month
    if (m < totalMonths) {
      currentMarket = currentMarket * (1 + monthlyMarketReturn) + monthlyContribution;
      currentCash = currentCash * (1 + avgCashMonthlyRate);
    }
  }

  return { snapshots, missingRateItems };
}

/**
 * Formats a month number into a readable date label relative to today.
 * @param {number} monthOffset
 * @returns {string} e.g., "Jun 2027"
 */
export function monthToLabel(monthOffset) {
  const d = new Date();
  d.setMonth(d.getMonth() + monthOffset);
  const month = d.toLocaleDateString('en-US', { month: 'short' });
  const year = String(d.getFullYear()).slice(-2);
  return `${month} '${year}`;
}
