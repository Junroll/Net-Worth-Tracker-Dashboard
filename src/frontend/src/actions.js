// Bridge for inline actions in the remaining interactive HTML widgets.
import { showPoint, drillActivity, clearDrill } from "./ui/activity.js"
import { commit } from "./ui/api.js"
import { changeGrouping, nav, range, choose, pauseMotion, dismissDialog, focusAccount, render } from "./ui/app.js"
import { Buckets } from "./ui/buckets.js"
import { toggleSeriesVisibility, inspectIncome, toggleIncome } from "./ui/earnings.js"
import { create, trade, cashFlow, manage, openingRow, restoreAccount, editRate, editTransaction, actions, linkPayment, plan } from "./ui/forms.js"
import { Goals, goal } from "./ui/goals.js"
import { filterHistory, openHistoryDates, toggleBulk, historyPage, pickEntry, pickPageRows } from "./ui/history.js"
import { setMarketPeriod, switchMarket } from "./ui/markets.js"
import { toggleCalendar } from "./ui/pickers.js"
import { Constellations } from "./ui/constellations.js"
import { confirmBalance, chartSettings, quotesInfo, confirmCurrent, toggleSeries, eventDetails, updateBalance } from "./ui/views.js"

Object.assign(window, { changeGrouping, confirmBalance, Constellations, Goals, Buckets, nav, create, showPoint, drillActivity, clearDrill, range, goal, choose, chartSettings, pauseMotion, dismissDialog, toggleSeriesVisibility, inspectIncome, toggleIncome, trade, cashFlow, manage, openingRow, restoreAccount, editRate, filterHistory, openHistoryDates, toggleBulk, historyPage, pickEntry, pickPageRows, editTransaction, quotesInfo, setMarketPeriod, switchMarket, toggleCalendar, confirmCurrent, toggleSeries, focusAccount, actions, render, eventDetails, linkPayment, commit, plan, updateBalance })
