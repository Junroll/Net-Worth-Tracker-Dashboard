# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Versioning Scheme

This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) (`MAJOR.MINOR.PATCH`):
- **MAJOR (Primary):** Breaking architectural changes, massive core overhauls, or official stable release milestones (e.g., shifting from Alpha `0.x.x` to Production `1.0.0`).
- **MINOR (Secondary):** Adding new features, distinct components, or major environment additions in a backwards-compatible manner (e.g., adding a new analytics chart, multi-user support, or Dockerization).
- **PATCH (Tertiary):** Small backwards-compatible bug fixes, minor UI tweaks, refactoring internals, or documentation updates.

## [Unreleased]

### Added
- [Contributor guidance](../AGENTS.md), migration status, architecture decisions and SQLite upgrade policy.
- Lumen Lab with teal artwork, isolated installation, storage, credentials and backup rotation, build provenance and manual development installers.

### Changed
- Separated CI, development installers and manually confirmed production publication. Release checks now validate the source, versions, installer identities, exact assets and updater signatures.

## [3.11.1] - 2026-12-27

### Changed
- Lumen now checks the dedicated lumen-releases repository for desktop updates. Install 3.11.1 manually once to switch to the new update location.

## [3.11.0] - 2026-12-27

### Added
- Check for desktop updates automatically at launch and daily, or from Settings → About. Review release notes in Notifications and choose when to install and restart.
- Signed updates for Apple Silicon and Intel Macs, Windows x64 and Debian amd64.

## [3.10.2] - 2026-12-27

### Added
- End or reactivate an income schedule, or create an ended schedule for former employment. Ended schedules retain transaction links and saved budgets while dropping out of forecasts, reminders, automatic deposits and new North Star plans.

## [3.10.1] - 2026-12-27

### Fixed
- Removed the sample ledger label and date from the Schedules footer.

## [3.10.0] - 2026-12-27

### Added
- North Star monthly budgets with scheduled or manual income, fixed and percentage allocations, optional manual spending, reusable templates and backup support.

### Changed
- Goals, Constellations and North Star use the selected display currency and dated exchange rates. Budgets retain their original currency.
- Updated navigation, empty states, large amount formatting and the guided tour. Quick add follows North Star and shows its keyboard shortcut.

## [3.9.2] - 2026-12-26

### Added
- Link or unlink past income from schedule details. Search all eligible income or start with matches by source, type and account. Changes preserve historical ledger values and the next due date.

## [3.9.1] - 2026-12-26

### Fixed
- Income and Schedules are available as default landing pages. Both pages now use the shared empty view with an action to get started.

## [3.9.0] - 2026-12-26

### Added
- Income now has its own navigation entry with Schedules for fixed and variable deposits, a 30-day forecast, and reminders. Fixed deposits can be recorded automatically. Variable deposits ask for the actual amount.
- Quick Add opens a new income schedule with ⌘K or Ctrl+K followed by 8.

### Changed
- Mobile navigation follows desktop order. More groups Constellations under Goals, and Tasks labels recurring items Repeating.

## [3.8.5] - 2026-12-26

### Fixed
- The desktop restore dialog places the file picker on its own line with the same spacing and width as the backup source selector.

## [3.8.4] - 2026-12-26

### Fixed
- Income chart tooltips now use Activity’s date range, totals, aligned amounts and positioning. The breakdown markers match each source or type on the bar.

## [3.8.3] - 2026-12-26

### Changed
- Income history now uses Activity’s transaction count, page navigation and 25, 50 or 100 rows per page. Changing a filter returns to page one.

## [3.8.2] - 2026-12-26

### Fixed
- Restored the Data & Storage breakdown on SQLite builds without dbstat. Category estimates are labeled, while database size and unused space remain measured.

## [3.8.1] - 2026-12-26

### Changed
- Open Income from the Activity summary card. Chart points still filter transaction history.
- Income history now has aligned, read-only rows directly on the page. Edit transactions in Activity.
- Income shares Activity’s time selector, including 5Y and Custom. Charts group by month through two years, quarter through five years and year thereafter. All on Income starts with the first income entry.
- Desktop packaging also runs for version updates explicitly marked `[build desktop]` in the commit subject.

## [3.8.0] - 2026-12-26

### Added
- Income under Activity with period comparisons, monthly averages, source and type breakdowns, and searchable history.
- Searchable income sources with account-wide rename and merge. Paychecks, freelance, business and rental income require a source on entry. Existing unnamed income remains available for review.
- Gift, rental and business classifications. Interest uses the institution or account name, and dividends share one group.

## [3.7.1] - 2026-12-26

### Changed

- Move automatic backup setup to Make it yours alongside regional preferences. Align switches and keep Save and Cancel visible as the form scrolls.
- Build desktop installers automatically for new minor and major versions. Patch builds are available on explicit request.

## [3.7.0] - 2026-12-26

### Added

- Opt-in automatic desktop backups with configurable frequency, retention, password protection, change detection, history, restore and deletion. Preserve earlier histories across restore and data reset.
- Native Intel Mac builds alongside Apple Silicon builds, with separate DMGs and architecture checks.
- Local recovery copies before account deletion and optimization.

### Fixed

- Replace transaction fields, bucket controls and listeners together when changing transaction type.
- Restore desktop Save As with a suggested filename and remembered directory.
- Dismiss an open panel with Escape before leaving fullscreen.

### Changed

- Show dated totals and aligned breakdowns on Activity charts, use News for goal card titles and remove the date from the footer.

## [3.6.2] - 2026-12-22

### Changed

- Price history now separates refresh and quote times into two rows and folds chart intervals into an expandable guide.

### Fixed

- The market clock shows the latest successful five-minute price retrieval. Hover or tap for the quote timestamp. Empty and failed requests retain the previous refresh time, and imported prices use a quote label until refreshed.

## [3.6.1] - 2026-12-22

### Added

- Support Lumen from the profile menu, Settings → About or the page footer. Choose a one-time contribution on Stripe after selecting Continue to Stripe. Desktop opens the default browser and web opens a new tab.
- The drawer shows the $2 minimum and refund policy. Opening it makes no payment requests and sends no ledger data.

## [3.6.0] - 2026-12-21

### Added

- First-run setup for empty ledgers with regional preferences, native or browser .lumen restore, and an optional nine-step tour.
- A Local User profile card in Settings and tour shortcuts in Profile and Settings → About.
- First-action prompts across Overview, Accounts, Investments, Activity, Goals and Tasks. Constellations retains its original welcome screen.

### Changed

- Confirmed deletion returns to onboarding. Resetting preferences keeps the ledger and skips setup.
- Desktop launch checks exercise the first-run skip action and verify that Overview renders.

## [3.5.5] - 2026-12-21

### Changed

- Desktop uses `lumen.db` and migrates the previous `networth-dev.db` on first launch when the new file is absent. Docker retains its development filename.
- The native desktop restore dialog filters for Lumen backups. Desktop and web imports reject empty files and incorrect extensions before preview. Backup content checks and restore confirmation remain in place.
- Both complete and standard restores schedule a background price catch-up. Crypto history uses UTC date boundaries to cover the evening across midnight UTC.

## [3.5.4] - 2026-12-21

### Fixed

- Overview shows the newest quote time used for live valuation, even when the daily chart has a midnight entry. Historical chart prices and refresh schedules are unchanged.

### Changed

- The macOS disk image opens with a Retina background and a drag-to-Applications layout. Windows setup uses Lumen artwork on the welcome, header and finish panels. Debian packages include financial app metadata and a searchable launcher.

## [3.5.3] - 2026-12-21

### Changed

- Desktop starts the ledger alongside the window, installs the runtime once and loads market libraries only when quotes are needed.
- Desktop opens from SQLite, including saved exchange rates. Market updates and history maintenance run in the background after the first dashboard response.
- A Lumen launch screen covers startup until the selected page, privacy prompt or error is ready. Installer checks report first launch and reopening times.

## [3.5.2] - 2026-12-21

- Stream standard and complete .lumen v2 backups beyond 256 MiB with optional password protection and authenticated chunks. Continue reading v1 files.
- Show progress and allow cancellation during export, preview and restore. Check free space and validate incoming records before replacing the ledger.
- Save a native SQLite recovery copy before restore and make dated copies available from Settings → Data & Storage → Import.
- Reserve unique desktop export filenames even when two saves share a timestamp.
- Keep the existing market price retention periods.

## [3.5.1] - 2026-12-21

- Read the current project version in Docker development and verify that the packaged frontend and desktop shell match the installer version.
- Check exported backup contents on all platforms and enforce the Unix permission test on macOS and Linux only.
- Show reminders and balance review tasks in notifications and on the bell indicator only when overdue, due today or due in the next six days.
- Keep charts in place when completing tasks or confirming unchanged balances. Balance adjustments still refresh the charts.
- Size the mobile More menu to its contents and slide it up on open and down on close. Respect reduced motion settings.

## [3.5.0] - 2026-12-21

- Add Data & Storage, Maintenance and Danger Zone to Settings, including storage usage and before/after results.
- Export a standard ledger or a complete offline backup with optional password protection. Preview imports, save a recovery copy and replace records atomically.
- Optimize covered price history offline, rebuild market caches in batches and run a full balance check on demand.
- Reset display preferences separately from typed confirmation to erase the local ledger.

## [3.4.4] - 2026-12-20

- Show actual opening quotes and compress overnight, holiday and weekend gaps on weekly stock charts. Keep crypto continuous.
- Preserve small negative values with a compact margin below the zero tick.

## [3.4.3] - 2026-12-20

- Cache completed daily balances and net worth, replay edits and reconcile all history every six months.

## [3.4.2] - 2026-12-20

- Standardize chart intervals, persist hourly prices and prune expired intraday observations.

## [3.4.1] - 2026-12-20

- Backfill account types, store daily Frankfurter rates in SQLite and include them in portable snapshots.

## [3.4.0] - 2026-12-20

- Choose a currency for new cash, debt and asset accounts. Existing accounts retain USD.
- Use cached Frankfurter reference rates to report totals and historical net worth in the selected display currency.
- Suggest a received amount for cross-currency cash transfers and preserve both confirmed amounts.
- Add a Settings section index on the right, with a horizontal version for narrow screens.

## [3.3.0] - 2026-12-20

- Restore the profile menu next to notifications and add a Settings page for Local User with the installed version.
- Preview date, number, time and week preferences before saving. Apply the week boundary to both calendars and Tasks grouping.
- Add reduced motion, default landing page and a startup privacy screen. Preserve explicit links and system motion restrictions.
- Keep preferences on the device. Warn before leaving with unsaved changes and retain drafts during dashboard refreshes.

## [3.2.0] - 2026-12-20

- Replace IRA and 401(k) choices with Retirement and 529 Plan with Education. Upgrade existing portfolios in place without renaming accounts or changing holdings or transactions.
- Suggest institutions only from saved accounts. Keep free text optional and group equivalent spellings regardless of case or extra spaces.
- Use the shared Lumen calendar for task due dates, including overdue tasks.
- Start the Tasks template library empty and show the template picker only when a saved template exists. Previously customized templates remain available.

## [3.1.0] - 2026-12-20

- Add Tasks with list and calendar views, recurring schedules, completion history, reusable templates, subtasks, priorities and custom categories. Linked actions open existing transaction forms for confirmation.
- Show automatic account reviews separately from personal tasks. Open card statements reflect linked partial payments and reversals. Add actionable notifications and a pending indicator.
- Keep Goals and its Constellations expansion on the mobile bar, move Activity and Tasks into More, and make Quick Add toggle on a second press.
- Upgrade existing task rows in place. Preserve account references in portable snapshots and verify task persistence when restarting the desktop ledger.
- Prevent simultaneous completions from creating duplicate reminders and protect task links when older ledger routes move or delete accounts.
- Open the correct security from both the holding row and ticker in Investments. Repair saved links containing an extra `null` account segment and preserve account-specific navigation.

## [3.0.0-alpha.6.2] - 2026-12-19

- Preserve the macOS Python ledger's original PyInstaller signature while signing the outer Tauri app with the hardened runtime. Check that the DMG contains the same ledger executable and launch it without the build environment's Python paths.
- Show native error strings and an explanation when the ledger exits before the first reply.

## [3.0.0-alpha.6.1] - 2026-12-19

- Package the Apple Silicon build as an ad-hoc signed app in a DMG. Verify the disk image and signatures after copying the bundle out. Upload individual native packages directly.
- Launch each packaged desktop application in CI and require the React overview to render against an isolated ledger.
- Limit Docker build contexts, use locked dependencies and remove the anonymous frontend dependency volume. Wait for backend readiness before starting Vite and verify the proxy in a separate Compose workflow.

## [3.0.0-alpha.6] - 2026-12-19

- Retire transaction, card, price and account upgrade helpers and automatic migration backups. Refuse incompatible older ledgers before initializing tables. Existing alpha.5 data and private backups remain in place.
- Add native desktop package targets for macOS, Windows and Debian Linux. Verify the frozen ledger before bundling and exercise the packaged service with temporary data after packaging.

## [3.0.0-alpha.5] - 2026-12-19

- Give every financial account a row and link each holding through a required foreign key. Store account type and bank on the account. Preserve dashboard keys and transaction IDs.
- Merge tracking data and revision checks into goals. Keep historical references, Constellations and contribution records.
- Back up and verify the automatic SQLite upgrade before committing. Retire the alpha.4 cleanup command and retain support for its legacy alert schema.
- Upgrade portable snapshots to version 2 and support restoring version 1. Enable foreign key enforcement in the local API.

## [3.0.0-alpha.4] - 2026-12-19

- Fix legacy alert migration during cleanup. Preserve milestone references to goals and report unresolved foreign keys before applying changes.
- Add a local account and tracking audit plus optional SQLite cleanup with a verified backup, preview and transactional validation.
- Remove redundant indexes and use indexed lookups for the latest quote per requested symbol.
- Share database initialization across the API and maintenance tools. Track manual value changes and add internal portable snapshots with stable references and fresh-database restore.

## [3.0.0-alpha.3] - 2026-12-19

- Separate dashboard requests from account, transaction, card, goal and holding services. Keep the same API paths, response fields, validation and SQLite schema.
- Share cash and trade calculations, portfolio metrics and goal progress across reads, writes and scheduled alerts. Delete linked transaction annotations using the exact records removed by the ledger service.
- Route equity and crypto backfills through the same local provider and scheduler, retaining distinct market hours.
- Remove unused settings and alert schemas, obsolete market wrappers, the empty scripts package and unused UI exports. Keep database migrations, compatibility endpoints and embedded font licenses.
- Add common Python and TypeScript replay examples for fractional trades, closing and reopening positions, and half-cent settlement.

## [3.0.0-alpha.2] - 2026-12-19

- Remove Bubbles, its switcher and its saved view controls. Old links return to Overview. The next dashboard settings write clears obsolete flags without changing balances or other preferences.
- Convert dashboard widgets, charts, account and transaction dialogs, pickers, buckets, goals and Constellations to React and TypeScript. Replace HTML strings and global action dispatch with JSX and callbacks.
- Bundle icons through Lucide React and remove the desktop permission for inline scripts. Rebuild the frontend dependencies volume when upgrading from alpha.1.

## [3.0.0-alpha.1] - 2026-12-19

- Move Lumen into React, TypeScript and Vite modules. Retire the unused dashboard and its dependencies. Keep interactive widgets working through a temporary controller bridge.
- Extract ledger replay and Constellations layout logic. Move the map model alongside the other database models.
- Consolidate local equity and crypto fetching behind a provider interface. Preserve existing quotes and record metadata for new bars.
- Track private record identities, revisions and deletions locally. Add an experimental Tauri desktop shell with a private Python service. Cloud sync and mobile packaging remain planned.

## [2.12.0] - 2026-12-19

- Add Constellations under Goals with an empty map, a guide, shared milestones, prerequisites, progression links and editable layouts. Store pathways and archives in the local database.
- Link existing goals or create a goal while saving a milestone. Only goals created there appear under Constellations until fulfilled or archived.
- Animate the mobile navigation bar, add desktop Quick Add shortcuts and move archive and delete confirmations into side panels with a Back button.

## [2.11.1] - 2026-12-18

- Show the target date beside the priority on goal cards, including annual deadlines. Keep the monthly amount or status visible.

## [2.11.0] - 2026-12-18

- Give Goals its own page with priority ordering and Active, Achieved, Fulfilled and Archived views. Keep task reminders on Overview.
- Track multiple accounts or buckets, total net worth, assets, all investment accounts or manual contributions. Prevent overlapping account and bucket selections within one goal.
- Show progress history, optional target dates and monthly targets, required monthly amounts and optional January resets for manual goals.
- Remember observed achievements when balances fall. Fulfillment locks the recorded value. Support editing, archiving, restoring and confirmed deletion without moving account funds.
- Read existing balance goals, including aggregate metrics, and flag unknown tracking sources for review. Store additional tracking details in a new goal_tracking table created on backend startup.

## [2.10.1] - 2026-12-18

- Collapse the bucket chart and list from the Buckets heading. Remember each account’s preference in this browser while keeping Move funds and New bucket available.

## [2.10.0] - 2026-12-18

- Add persistent buckets to cash accounts with customizable names, colors, icons, ordering, balance charts and allocation history. Existing balances and interest start in Unallocated.
- Select buckets from a donut or list. Split deposits, earned income, withdrawals and both sides of transfers by amount or percentage.
- Move, archive or delete buckets without changing account balances or net worth. Archiving keeps history. Deleting returns allocations to Unallocated and preserves ledger transactions.
- Check dated allocations and linked transfers before saving. Reject changes that would leave a bucket or Unallocated short.
- Update bucket panels in place and animate drawer dismissal via Escape, the close button or a backdrop click.

## [2.9.4] - 2026-12-17

- Draw the average balance overlay as a solid line while preserving its left-to-right reveal and monthly markers.

## [2.9.3] - 2026-12-17

- Draw 1D investment bubbles and account cards from the same timestamped prices as the main chart. Leave the mini chart empty when intraday coverage is insufficient.

## [2.9.2] - 2026-12-17

- Include uninvested cash in combined investment and crypto balances, charts and allocation weights. Show nonzero cash separately in holdings without attributing investment gains to it.
- Share the market status indicator with individual accounts and securities, using quote times for their own holdings.

## [2.9.1] - 2026-12-17

- Compare 1D stock gains against the previous recorded close across Investments, accounts, securities and Largest movers. Show a dashed previous-close line without changing intraday quotes. Keep crypto on a rolling 24-hour comparison.
- Withhold aggregate gains when a holding lacks a comparison price.

## [2.9.0] - 2026-12-17

- Show today’s dollar gain or loss beside total unrealized gain or loss in holdings. Use current units and the previous recorded trading close for stocks, or a rolling 24-hour comparison for crypto. Show a dash for missing history.

## [2.8.8] - 2026-12-17

- Roll changed live balances, prices, gains, percentages and summary metrics on automatic refreshes. Match holdings by symbol as rankings change and respect reduced motion.

## [2.8.7] - 2026-12-17

- Keep chart lines and fills steady on background refreshes across Investments, Crypto and account details. Navigation and manual timeframe changes still animate.

## [2.8.6] - 2026-12-17

- Check for newly saved prices every 15 seconds while visible and on return to the tab or closing a dialog. Skip unchanged quote snapshots between five-minute full syncs.
- Prevent overlapping background refreshes and discard stale responses during edits.

## [2.8.5] - 2026-12-17

- Show a gently pulsing lavender underline beneath Investments during scheduled stock market hours.
- Smooth chart joins on narrow screens while preserving quoted values, timestamps and turning points.

## [2.8.4] - 2026-12-17

- Match the market pulse to the active chart, lavender for Investments and amber for Crypto.
- Roll changed net worth digits during background refreshes without replaying the overview chart entrance. Respect reduced motion.

## [2.8.3] - 2026-12-17

- Open Investments on 1D during scheduled U.S. trading hours and 1M otherwise. Keep Crypto on 1M by default and preserve manual selections during refreshes.
- Show a mint indicator beside the quote time during trading hours and around the clock for Crypto. Respect reduced motion.

## [2.8.2] - 2026-12-17

- Center the empty balance reminder in Notifications.

## [2.8.1] - 2026-12-17

- Arrange account shortcuts in a responsive grid with labeled icons. Move Settings beside Close to keep transaction actions together.

## [2.8.0] - 2026-12-17

- Add portfolio-wide Activity charts for card spending, earned income and interest and dividends. Show period totals, monthly averages, prior-period changes and source breakdowns. Exclude card payments and ordinary deposits from spending and earned income respectively.
- Start Activity at six calendar months including the current month. Share the timeframe with history and use weekly, monthly, quarterly or adaptive intervals. Select a chart point to filter history by date and category, with independently removable filters.
- Apply the 12px account-row inset to transactions, recent activity, goals, upcoming tasks, reminders, notifications, movers, holding details and outer table cells.

## [2.7.1] - 2026-12-17

- Add 12px of horizontal padding at both ends of each account row while keeping the full row highlighted.

## [2.7.0] - 2026-12-17

- Add Paycheck, Freelance / Contract and Other income classifications with optional searchable employer or client names. Existing deposits keep their classifications.
- Reclassify up to 500 standalone credits together from Activity or account history. Review the selected count and total before saving. Transfers and linked payments stay protected.
- Keep selections across pages and clear them on filter changes. Leave the bulk source blank to preserve individual income sources.
- Move account shortcuts to the left of the right-aligned balance and extend the hover and keyboard focus highlight across the whole row.

## [2.6.0] - 2026-12-17

- Record credit card statements separately from purchases. Autofill payment amounts, statement-month notes and the previous funding account. Dates and amounts remain editable.
- Link or unlink full and partial payments from transaction details. Block overpayments against a linked statement and deletion of a statement with linked payments.
- Show average and highest statements, last payment and total payments for the selected chart period. Add contextual account actions on hover and keyboard focus, with a menu on touch devices.
- On first startup, treat all existing credit card charges in this development ledger as statements. Link unambiguous payments without creating new withdrawals. Verify event history and balances before committing. Keep the local backup under src/backend/.lumen-backups until the first startup after seven days.

## [2.5.0] - 2026-12-16

- Record bank APY changes by effective date, including backdated entries and same-day corrections. Preserve existing rates with unknown start dates.
- Show calendar months in earnings breakdowns, flag partial months and keep summary totals aligned with the selected graph dates.
- Add independently scaled monthly average balance and portfolio value lines, interactive legends and monthly details. Hide income categories with no activity in the period.
- Adapt chart labels and cash balance ranges for small changes. Increase the spacing below the Investments and Crypto switcher.

## [2.4.0] - 2026-12-16

- Add permanent account deletion from lumen-dev-free, with a confirmation dialog and a full-width button pinned below the scrolling account settings form.
- Remove holdings, transactions and associated dashboard settings together. Block deletion when another account, goal or scheduled task depends on the records.
- Return to Accounts after deletion and keep archiving available for preserving history.

## [2.3.0] - 2026-12-16

- Switch between investments and crypto above the chart while preserving independent timeframes.
- Separate recorded interest and dividends from other cash flows in Change in wealth.
- Show account earnings and consolidated investment income with expandable monthly bars. Use daily closing balances for historical savings metrics.
- Show linked goals above account transaction history only when present.

## [2.2.1] - 2026-12-16

- Show the cost basis of remaining units in a Total cost column immediately before Value in all holdings tables.

## [2.2.0] - 2026-12-16

- Separate investments and crypto into independent charts, metrics, holdings, allocations and movers.
- Use timestamped quotes for the latest observed US regular session and a rolling 24-hour crypto window. Show times in Eastern time and leave unobserved endpoints unfilled.
- Reprice current quantities for intraday views because trades are date-only. Keep longer-range charts on daily history.

## [2.1.0] - 2026-12-16

- Add independent transaction history filters for accounts, securities and Activity, including custom calendar ranges, search, transaction type and sort order.
- Default to the newest 50 entries across all dates, with page sizes of 25, 50 or 100. Show the latest five entries on Overview.
- Keep chart periods and the account metrics they drive independent of transaction filters.

## [2.0.2] - 2026-12-16

- Show action icons and signed cash movements in activity lists. Interest and dividends share the deposit color with distinct icons. Transfers show direction when viewing either account.

## [2.0.1] - 2026-12-16

- Align allocation legends in responsive columns.
- Shake account bubbles during a one-second hold. Releasing during the shake cancels navigation.
- Allow APY updates in checking and savings settings without changing recorded balances.
- Record dividends and relabel standalone cash deposits as deposits, interest, or dividends without changing ledger amounts or dates.

## [2.0.0] - 2026-12-16

### Added

- Introduced the Portfolio and Bubbles dashboards, account pages, consolidated investments, activity, and account-specific trade panels.
- Added scrolling account cards with gradual edge blur. Both Lumen marks return to the overview. Hold an account bubble to open its detail page.
- Saved view selection and switcher visibility independently in local user settings.
- Added a dashboard API that reads existing account groups, prices, and dated transactions. Linked cash movements and deletions use the ledger's transaction service.

### Changed

- New databases start empty. Removed automatic demo writes, the seed script, and the reset-to-demo endpoint. Existing records are preserved.
- The frontend proxies API requests to FastAPI. Docker publishes both services on loopback.

## [1.2.0] - 2026-12-16

### Added

- Equity and crypto holdings show weighted-average cost, remaining cost basis and separate realized and unrealized gains.
- Purchases and sales can move cash through a checking or savings account. Removing either linked transaction reverses both. External funding remains the default.
- The first upgrade of a legacy development database saves a verified SQLite backup in `src/backend/.lumen-backups/`. See [recovery instructions](README.md#local-data).
- Added synthetic regression coverage for portfolio valuation, transaction handling and migration.

### Changed

- Initial purchases and later trades use the same transaction rules. Quantities and prices are stored as decimal text in SQLite.
- Financial entries use calendar dates. Daily charts combine same-day activity into a closing position and retain individual entries in history. Market quotes retain their timestamps.
- Portfolio, ledger, goals and market updates share valuation logic. Holdings history now comes from the backend.
- Replaced the configurable dashboard with a temporary layout. Goals, tasks, alerts and financial calculators remain available.

### Fixed

- Partial sales release the proportional cost of the units sold. Trades that oversell historical holdings or leave a negative closing cash balance are rejected.
- Balance reconciliation preserves manually valued assets and loans.

### Removed

- Removed the local assistant, three-pane dashboard, custom widgets and effects, related settings and the classroom bank automation demo.

## [1.1.3] - 2026-04-14
### Added
- **Historical Alerts Viewer**: Implemented a "Past Notifications" expandable section in Alerts Settings with configurable history depth (25, 50, 100 alerts).
- **Nested Task Navigation**: Refactored the global navigation to group **Tasks** under the **Goals** portal for improved feature discovery.

### Fixed
- **Header Scroll Behavior**: Repositioned global Settings and Notification icons to scroll with page content while maintaining horizontal alignment with the PillNav.

## [1.1.2] - 2026-04-11
### Fixed
- **Goal Milestone Duplication**: Hardened alert engine to prevent redundant milestone alerts.

## [1.1.1] - 2026-04-11
### Added
- **Alert Sensitivity Controls**: Implemented backend-integrated thresholds for balance change notifications.
- **Evaluation Frequency Logic**: Refactored the backend Alert Engine to support user-customizable polling modes ('Live' vs 'Market Close').
- **Environment Configuration**: Integrated `dotenv` support across the frontend to dynamically target backend API endpoints via `VITE_API_URL`.
- **State Reconciliation Logic**: Integrated automatic settings synchronization between frontend Context and FastAPI persistent storage.
- **Consolidated Settings Architecture**: Migrated user settings to a unified JSON-backed model in `SettingsContext.jsx`, featuring automatic backend synchronization and localized `localStorage` persistence.
- **Settings Portal Expansion**: Added a dedicated "Alerts Settings" submenu to configure balance thresholds and evaluation modes.

### Fixed
- **N+1 Query Bottleneck**: Resolved a significant performance issue in the Alert Engine by batch-fetching cash account transactions, reducing database queries by over 90% for high-asset portfolios.
- **Alert Badge Logic**: Refactored the dashboard alert badge to strictly count unread alerts rather than the total alert array length.
- **State Synchronization Debouncing**: Implemented a 1-second debounce for settings synchronization to ensure backend consistency without overwhelming the API during rapid UI interactions.
- **SQL Hygiene**: Standardized Boolean filtering across all background services to comply with SQLAlchemy best practices.

## [1.1.0] - 2026-04-11
### Added
- **Automated Alert Engine**: Implemented a backend intelligence service (`alert_engine.py`) that monitors goal progress and portfolio events to surface real-time actionable alerts.
- **Recurring Task Scheduler**: Built a task engine (`task_scheduler.py`) to manage recurring financial obligations (Weekly/Monthly/Quarterly/Yearly), featuring automated 'next-due' calculation and progress tracking.
- **HoldingsSelector Workflow**: Developed a specialized, reusable modal component for granular asset selection and multi-mode (select/delete) ledger interaction.

### Changed
- **Performance Visualization**: Renamed "Trajectory" to "Performance" and updated the default timeframe to 1Y for more relevant historical comparison.

### Refactored
- **Polling Efficiency**: Consolidatetd background evaluation of alerts and tasks into the primary market-data heartbeat cycle via `APScheduler`.

## [1.0.3] - 2026-04-10
### Changed
- **Internal Caching & Sync**: Optimized background heartbeats to trigger reconciliation immediately upon historical data gap-fills.
- **Git Hygiene**: Added `test_networth.db` to the project's `.gitignore`.

## [1.0.2] - 2026-04-09
### Changed
- **Debt Paydown Baseline**: Fixed the debt paydown baseline projection to consistently use the 'AVALANCHE' strategy for more accurate interest-savings comparisons.

## [1.0.1] - 2026-04-09
### Added
- **Denormalized Ledger Engine**: Implemented real-time `current_price` and `value` persistence on `LedgerItem` records, enabling `O(1)` valuation reads for the primary dashboard.
- **Performance-Optimized Heartbeats**: Upgraded background market and crypto heartbeats to directly synchronize live prices into the denormalized ledger schema.

### Changed
- **Transaction-Ledger Sync**: Updated transaction CRUD logic to atomically push updates to denormalized ledger items, maintaining data consistency.
- **Version Lifecycle**: Bumped backend to `v1.0.1` to reflect major performance architecture improvements.

## [0.15.0] - 2026-04-08
### Added
- **Cascading Debt Paydown Engine**: Implemented a sophisticated simulation engine (`calculator.js`) that models Snowball and Avalanche strategies.
- **Strategic Budget Controls**: Replaced additive "Extra Payment" sliders with a "Total Monthly Debt Budget" model, automatically deriving the strategic surplus.
- **Negative Amortization Guardrails**: Added reactive UI warnings that flag debts where minimum payments fail to cover monthly interest accrual.
- **Comprehensive Debt Analytics**: Developed a detailed debt overview table in the Analytics portal showing real-time Principal vs. Interest impact per loan.
- **Unified Growth Trajectory**: Integrated debt paydown simulations directly into the main wealth trajectory charts for holistic net-worth forecasting.

### Changed
- **UX Terminology**: Renamed "Monthly Payment" to "Minimum Required Payment" across all ledger modals to clarify its role as the lender-mandated floor.
- **Strategy Comparison UI**: Enriched the Snowball/Avalanche comparison with "First Debt Free" metrics and plain-language psychological vs. mathematical rationale.
- **Chart Performance**: Refactored Recharts implementations with `allowDataOverflow` and unique strategy keys to ensure stable scaling during exponential interest growth.

## [0.14.1] - 2026-04-08
### Added
- **Premium Folder Animations**: Integrated staggered `framer-motion` transitions for account folder items, delivering a fluid "slide-down" entrance.
- **Unified Row Focus**: Re-engineered ledger interaction logic to combine row selection and transaction expansion into a single, focus-driven atomic interaction.

### Changed
- **Accessible Expansion**: Enabled row-wide expansion for Account Folder groups, allowing users to toggle folder visibility by clicking anywhere on the row.

## [0.14.0] - 2026-04-08
### Added
- **Event-Sourced Bank Ledger**: Expanded atomic transaction architecture to include cash accounts. Bank balances and historical net worth graphs are now dynamically calculated from Deposit/Withdrawal logs.
- **Bulk Database Aggregation**: Refactored Market and Goal calculation engines to use SQL bulk aggregation and batch market price fetching, eliminating N+1 query bottlenecks.
- **Bank Deletion Workflow**: Implemented interactive transaction deletion with specialized confirmation safety for final account entries.

### Changed
- **Goal Synchronization**: Re-architected `goals.py` to use dynamic transaction-based balances, ensuring accurate real-time progress for savings targets.
- **API Performance**: Transitioned from linear `O(N)` individual queries to constant `O(1)` batch operations for portfolio valuations.

### Fixed
- **Historical Accuracy**: Corrected initial deposit date parsing for backdated bank accounts to ensure historical graph precision.
- **UI Refresh**: Fixed a regression where the dashboard failed to auto-refresh after a bank transaction deletion.

## [0.13.0] - 2026-04-08
### Added
- Implemented **Atomic Transaction Ledger** architecture. All portfolio values and historical graphs are now calculated dynamically from individual Buy/Sell transaction logs.
- Engineered a **Closed Positions Archive** system. Assets with 0 shares are automatically moved to a dedicated, visually distinct archive segment to keep primary views focused.
- Created `Transaction` database model and `/api/transactions` CRUD routes to persist trade history.

### Changed
- **N+1 Query Resolution**: Refactored `get_ledger_items` utilizing SQLAlchemy `joinedload` and batched market price retrieval. This reduces database round-trips by ~90% on heavy dashboards.
- **Backend Standardization**: Renamed all temporary/test user ID variables to a semantic `CURRENT_USER_ID` architecture across all 7 route files.
- **UI Architecture**: Implemented `useMemo` based dashboard partitioning to separate active and closed positions with sub-millisecond grouping latency.

### Fixed
- Hardened backend security by applying missing user-ownership filters to all `goals.py` endpoints.
- Replaced unstable `dateutil` dependencies with native Python `datetime` parsing to fix "Failed to submit trade" errors and backend crashes.
- Resolved UTC-offset drifts in frontend date formatting by implementing a clean `formatLocalDate` utility.

## [0.12.0] - 2026-04-07
### Added
- Implemented global Account Grouping architecture natively across all overarching tables (`Holdings.jsx`, `EquitiesTable.jsx`, `CryptoTable.jsx`), replacing flattened item logs with highly legible and collapsible UI folders mapping securely to discrete user accounts.
- Engineered dedicated `/accounts` CRUD API utilizing SQLAlchemy ORM to safely scale generic account objects bound to `LedgerItems` schemas.
- Re-architected generic `LedgerItem` schema tracking payload to securely accept an `account_id`.

### Changed
- Refactored frontend table rows to map directly off discrete `holding.id` datasets instead of `ticker` definitions to permit structural tracking of decoupled identical shares (e.g., tracking "VOO" natively inside multiple different Brokerage or IRA accounts).
- Resolved massive `O(N)` backend lookup bottlenecks globally across `market.py` and `crypto.py`. Replaced iterative Python fetching loops resolving DB elements one-by-one with massively batched SQLAlchemy `in_` queries natively pooling aggregated history arrays securely from local RAM maps.
- Implemented native React `useMemo` hooks structurally caching generic item loop folders locally to actively suppress infinite virtual-dom teardowns when rendering heavy multi-layered Account table maps.

### Fixed
- Fixed critical state regressions inside `DetailedEquityGraph.jsx` where map tooltips and focus tracking colors disconnected due to decoupled `ticker` groupings. Overrode `dataKey` render mappings natively securely tracking absolute subset IDs.
- Realigned `ConfirmModal.jsx` within the overarching `/settings` duplicates toggle page seamlessly resolving an inaccurate "Delete Item" rendering text fallback mapping to appropriate warning strings.

## [0.11.5] - 2026-04-07
### Added
- Added pure CSS 'OLED Dark' and 'Light' UI theming architectures natively built into the global settings context manager.

### Changed
- Refactored `SettingsContext.jsx` to parse and stably reference dynamic multi-level UI configuration payloads securely without triggering runaway reactive DOM tears.

## [0.11.4] - 2026-03-23
### Fixed
- Fixed a package relative import configuration issue natively inside `seed.py` that caused a `ModuleNotFoundError` during backend container startup.
- Implemented a resilient Python `time.sleep` exponential backoff mechanism in `market_data.py` and `crypto_data.py` to prevent structural `yfinance` parallel batch failures and HTTP 28 timeouts during initial database gap fills.

## [0.11.3] - 2026-03-22
### Changed
- Refactored backend directory structure by migrating `crypto_data.py` and `market_data.py` from the `models/` directory into a new dedicated `services/` folder to adhere to standard structural segregation of database schemas and business logic.
- Relocated the `seed.py` initialization module from the core `app/` directory into a standalone `scripts/` folder at the project root.
- Updated all associated import paths natively across the `main.py` entrypoint and `ledger.py` router to securely consume the new namespace targets.

## [0.11.2] - 2026-03-21
### Added
- Created a global `SettingsContext` and `SettingsProvider` to manage and persist UI configurations via `localStorage`.
- Added a dedicated `/settings` page featuring a visual "Danger Zone" element.
- Added `allowDuplicates` context toggle to optionally permit identical ledger line items, injected natively into `Holdings.jsx` and `<AddItemModal>`.
- Upgraded `ConfirmModal.jsx` to mandate strict user-input text matching (`requireInput`, `expectedInput`) prior to un-locking destructive UI interactions.

### Changed
- Refactored `App.jsx` to map the new `<Settings />` route securely initialized beneath `<SettingsProvider>`.
- Updated frontend definitions to consume the `/api/ledger/all` mass-deletion backend endpoint dynamically via the new settings Danger Zone.

## [0.11.1] - 2026-03-21
### Added
- Created a `CompactGoalCard` UI component mirroring the main `/goals` portal cards but structurally optimized for the dashboard grid.

### Changed
- Decoupled and exported the native `/api/goals/` fetcher abstraction into the global frontend API utilities to enable parallel Dashboard background polling.

## [0.11.0] - 2026-03-21
### Added
- Implemented a Deterministic Goals Architecture and UI, adding a comprehensive `/goals` tracking portal.
- Created `Goal` database schema prioritizing `linked_metric` global evaluations and direct `LedgerItem` cross-referencing for dynamic progression calculations.
- Developed `CreateGoalModal.jsx` utilizing the shared `Stepper` component for unified, multi-step goal creation and linkage.
- Engineered backend `/api/goals` CRUD routes featuring dynamic mathematical interpolation for Liability Paydowns securely based on structured `original_loan_amount` datasets.
- Added a permanent `initial_balance` column natively to the `Goal` schema to strictly persist start-values for non-structured revolving liabilities (e.g., Credit Cards).

### Changed
- Extended `Goals.jsx` filter dropdown components natively with deeply integrated slate-border styling cleanly mirroring `Holdings.jsx` aesthetics.
- Re-architected `LIABILITY_PAYDOWN` backend calculation mechanics to accurately mathematically fallback from direct `original_loan_amount` payloads securely into immutable `initial_balance` snapshots, permanently fixing moving-target reduction visual bugs.

## [0.10.4] - 2026-03-20
### Added
- Added unique duplication validation natively inside `AddItemModal` to reject globally matching `Name`, `Address`, or `Ticker` ledger entries.
- Injected an `allowDuplicates` boolean prop into the `AddItemModal` component in preparation for a future user settings toggle.
- Added strict `date_purchased` validation logic within the `AddItemModal` stepper to natively reject future purchase dates.
- Created `ConfirmModal.jsx` to seamlessly replace the rigid native OS `window.confirm` deletion popup with a branded, custom dark-mode React Portal UI.

### Changed
- Explicitly swapped "All Types" and "All Categories" filter dropdown labels natively across `Holdings.jsx` to correctly map against table column semantics.
- Broadly renamed the overarching "Add Sub-Account Line Item" dashboard button safely to "Add Line Item" to rapidly simplify UI terminology.

## [0.10.3] - 2026-03-20
### Added
- Implemented a resilient success checkmark animation step within the `Stepper` component to gracefully mask API network latency and provide absolute visual confirmation upon ledger item creation.

### Changed
- Replaced the unbounded `MAX` timeframe filtering option natively across all dashboard charts and historical fetching endpoints with a strict `15Y` (15-Year) limit to optimize backend computational load and standardize timeline visualizations globally.

## [0.10.2] - 2026-03-20
### Added
- Expanded the generic Add Item Modal UI to natively surface a dynamically conditional `date_purchased` input bound to all cash, liability, and real estate configurations.
- Injected an explicit `/api/ledger/all` mass-deletion REST endpoint to programmatically clear strictly scoped user DB data in preparation for the future `/settings` route.

### Changed
- Stabilized the FastAPI schema ecosystem to broadly ingest `date_purchased` strings as an `Optional[str]` across all standard line-item components (e.g., `CashAttributes`, `RealEstateAttributes`) via their base Pydantic schemas.

### Fixed
- Architected a strict baseline fallback to Epoch Zero for all generic non-investment `Holdings.jsx` metrics lacking a strict manual date. This mathematically overrides raw `created_at` timestamp tracking, preventing generic cash from being wrongfully excluded from historical chronological time-series aggregations on the global dashboard.

## [0.10.1] - 2026-03-20
### Added
- Implemented a centralized `useScheduledPolling` custom React hook extracting the core 5-minute synchronous polling timeout logic into a reusable utility.

### Changed
- Integrated `useScheduledPolling` actively into `Dashboard.jsx`, enabling the overarching Equities and Crypto timeline widgets to silently auto-refresh in parallel without user intervention.
- Expanded `get_portfolio_value` and `get_ledger_items` API calculations to dynamically parse live market pricing overrides for `LedgerItemType.CRYPTO` parallel to existing equities logic.
- Expanded inline error logging contexts explicitly when fetching history streams across `Equities.jsx` and `Crypto.jsx`.

### Fixed
- Resolved a UTC-localization shift causing manually entered purchase dates to occasionally render locally as the prior calendar day across holdings tables and line graphs.
- Mapped the generic tracking tables inside `Holdings.jsx` to correctly prioritize `item.attributes.date_purchased` payloads over the raw database record creation timestamps.


## [0.10.0] - 2026-03-20
### Added
- Expanded the `At a Glance` grid inside `Dashboard.jsx` mapping hooks to natively parse extended `MORTGAGE`, `CREDIT_CARD`, `AUTO_LOAN`, `STUDENT_LOAN`, and `CUSTOM_LIABILITY` enumerators.
- Extended Equities tooltip logic to explicitly display `(during market hours)` annotations over relevant refresh widget descriptions.
- Redisigned `Dashboard.jsx` providing a separate `Equities` and `Crypto` graph section that updates in real time independently of each other.

### Fixed
- Re-architected `isinstance` validations across `crypto_data.py` and `market_data.py` background processes to securely unspool Pandas DataFrames when single-ticker API queries are encountered.
- Implemented an `existing_items` safeguard inside `seed.py` that actively protects persistent user SQLite ledger rows from being perpetually overwritten across FastAPI server container restarts.

## [0.9.1] - 2026-03-19
### Changed
- Replaced default dynamic timestamp tick generation with rigid `category` scales strictly during `1W` Equity timelines to mathematically eradicate graph right-skew visual distortion.
- Restructured `market.py` backend fetching to computationally pad missing intraday market gaps (`09:00` to `16:00`) utilizing robust last-known-close forward-filling, feeding pure linear data to the `1W` charts.
- Explicitly bounded `1D` Equity charts to static `[9:15 AM, 4:15 PM]` X-axis visual domains regardless of accrued trading minutes, generating uniform hourly visual ticks natively across all Dashboard and Table graph variants.
- Enforced hardcoded YY multi-year tooltip string generation consistently across `timeSpanHours > 8760` queries across all inline and primary `LineChart` nodes.

### Fixed
- Patched an architectural oversight dropping the `"6M"` literal string key inside `crypto.py` and `market.py` fastAPI route dictionaries, resolving the timeline fallback default to `MAX`.

## [0.9.0] - 2026-03-19
### Added
- Integrated a comprehensive Cryptocurrency Portfolio portal (`/holdings/crypto`) mirroring the Equities architecture, complete with dedicated dynamic table UI and customized charting tools.
- Implemented `CryptoHistory` SQLite caching layers leveraging `pytz.utc` natively for round-the-clock absolute timestamping.
- Built active 24/7 background caching functions (`run_crypto_startup_gap_fill`, `run_crypto_heartbeat`) explicitly ignoring standard market hour protections to natively support crypto ecosystems.

### Changed
- Re-architected FastAPI `lifespan` threading constraints to sequentially execute overlapping gap-fill and heartbeat queries iteratively locally on one thread.
- Updated `yfinance` background fetches (`intraday_data`) safely expanding API calls from `period="1d"` to `period="5d", interval="5m"` guaranteeing rolling high-fidelity 24-hour visual scopes instantly on app-launch.
- Upgraded the overarching `<Line>` rendering layer natively injecting `connectNulls={true}` to bridge timestamp mismatch gaps across complex multi-ticker queries visually.
- Extended the UI `AddItemModal` modal stepper to natively handle granular `CRYPTO` schema attributes successfully targeting `date_purchased`, `quantity`, and `ticker`.

## [0.8.3] - 2026-03-19
### Changed
- Refactored `Holdings.jsx` timeline mathematical engine from an expensive `O(N*M)` nested array sweep down to native `O(N + M log M)` chronological event queues, permanently flattening localized CPU utilization during amortized liability back-tracking across massive data scales.
- Refactored all Recharts X-Axes (`EquityGraph.jsx`, `DetailedEquityGraph.jsx`, `EquitiesTable.jsx`) to forcefully intercept native mathematical timeline bounds natively utilizing customized `getUniqueDayTicks` mapping arrays, cleanly guaranteeing exactly one explicit date label per calendar day.
- Removed the redundant `1W` timeframe filter off the static overarching `Holdings.jsx` dashboard graph to streamline timeline utility.

## [0.8.2] - 2026-03-19
### Added
- Created a robust localized mathematical engine (`generateCombinedHistory`) inside `Holdings.jsx` to dynamically project true reverse-amortizing debt and flat static assets atop the live Equity market history timeline.
- Added `1D` (1 Day) charting option to the main overarching historical timeframes navigational toggle.

### Changed
- Re-architected both overarching and Detailed Recharts graph X-Axes scaling from legacy Category string formats strictly over to Native Unix Time Scales, instantly resolving aggressive visual tick-label repeats caused by data crowding.
- Contextualized the dynamic tooltip labels on the `EquityGraph` to shift from "Assets" to "Equities" conditionally based on mounting route context.

### Fixed
- Fixed visual state collision glitches during Dashboard timeframe toggling by explicitly destroying component load-states locally to force "Awaiting historical data" loading screens.

## [0.8.1] - 2026-03-19
### Added
- Created a robust pure-CSS speech-bubble tooltip system within `ValidatedInput.jsx`, capable of dynamic `left` or `right` positional rendering to prevent modal overflow in multi-column grid layouts.
- Added analytical tooltips to `monthly_payment` and `property_tax_annual` inputs to clarify their role in future forecasting features.
- Integrated `framer-motion` layout animations into the `PillNav` component to seamlessly animate structural expansion and shrinkage when resolving deeply nested sub-nav route groups.
- Applied dynamic `dataMin`/`dataMax` domains to unified `EquityGraph.jsx` to tightly fit line values to the vertical chart axis, making visual bounds significantly more precise.

### Changed
- Shifted all dashboard ledger endpoints (`get_ledger_items`, `get_portfolio_value`) to compute equity values directly against the local `EquityHistory` tracking table, dynamically pushing live `yfinance` prices to the UI natively.
- Refactored `LedgerItem` schemas and `AddItemModal` to replace isolated `escrow_amount` and `credit_limit` payloads with a unified `monthly_payment` field structure for structured liabilities.
- Restricted `<input type="date">` entries natively to 4-digit years to prevent invalid oversized database entries.

### Removed
- Fully deprecated and removed all `finnhub-python` dependencies, `.env` imports, and associated API fallback logic from the backend architecture (`market.py`, `pyproject.toml`).

### Fixed
- Fixed dark mode visual bugs in `ValidatedInput` by globally applying `[color-scheme:dark]` and conditional empty-state text slate coloring to ensure calendar picker icons remain visible.
- Resolved microscopic vertical layout misalignments for absolutely positioned dollar-sign inline decorators within `AddItemModal.jsx`.
- Clarified the "Data refreshes every 5 mins" UI badge on the detailed equities graph to explicitly denote it only applies `(during market hours)`.

## [0.8.0] - 2026-03-18
### Added
- Upgraded the `PillNav` top navigation bar with fluid `framer-motion` layout animations, creating a continuous sliding-highlight UX across grouped subpages.
- Escaped local DOM constraint bounds by migrating `AddItemModal` architecture to a React `createPortal` at the document root, guaranteeing overlay supremacy against `<nav>` headers.
- Implemented robust UI logic for the `AddItemModal` stepper to safely swap the "Current Value" metric with a "Purchase Price" input exclusively during Equity creation.

### Changed
- Refactored the generic "Investment Portfolio" subsystem strictly into the new "Equities" category across both frontend schemas and backend ORM.
- Renamed all associated React routes and nested components from `/holdings/investments` to `/holdings/equities`.
- Strictly enforced `purchase_price`, `ticker`, `holdings`, and `date_purchased` as required properties for all `LedgerItemType.EQUITY` entries within the Pydantic schemas.
- Modified FastAPI `run_startup_gap_fill` and `run_heartbeat` background daemons to target `.EQUITY` variants, resolving startup crashes triggered by deprecated models.
- Updated `seed.py` routines to mock granular portfolio configurations incorporating static backdated `date_purchased` entries securely.

## [0.7.1] - 2026-03-18
### Added
- Added an adjustable "Dynamic Sort" toggle within the detailed investments UI, granting users the ability to sort timeline tooltips by real-time vertical values or stable final-price order.

### Fixed
- Fixed an `APScheduler` race condition dropping the final 4:00 PM `run_heartbeat` fetch due to standard millisecond execution delays, by padding the upper-bound validation schedule.

## [0.7.0] - 2026-03-18
### Added
- Integrated `yfinance` into the backend to fetch historical and intraday market prices natively.
- Implemented `APScheduler` background service to fetch live market prices silently every 5 minutes (`cron` minute='*/5').
- Created `EquityHistory` SQLite SQLAlchemy table to persistently cache the fetched market data, protecting against API rate limits.
- Established a Startup Gap-Fill component tied to FastAPI's lifespan manager to automatically backtrack missing historical records up to the year 2000.
- Added dynamic Y-axis domains `['dataMin', 'dataMax']` to both overarching and stock-specific Recharts instances to significantly improve visibility of daily fluctuations.
- Implemented an exact wall-clock synchronization polling mechanism in `Investments.jsx` to fetch new data strictly 15 seconds after the backend's 5-minute cron job finishes.

### Changed
- Modified X-axis tick formatters on investment graphs to switch to time-based values (`HH:MM AM/PM`) for timeframes under 48 hours.

## [0.6.1] - 2026-03-18
### Added
- Implemented inline Type (Asset/Liability) and Category filtering dropdowns on the `/holdings` page, allowing dynamic sorting of ledger line items.

### Fixed
- Fixed routing behavior on the Dashboard's "Investment Portfolio" tile, allowing seamless navigation to `/holdings/investments` by clicking the exterior tile container rather than just the inner graph.

## [0.6.0] - 2026-03-18
### Added
- Added a detailed `/holdings/investments` view with comprehensive multi-line performance charts and an expandable holdings table displaying cost/market value dynamically.
- Added dynamic HSL color generator (`utils.js`) for infinitely scalable ticker tracking without color collisions.
- Added a unified interactive time period selector (1D, 1W, 1M, 6M, YTD, 1Y, 5Y, MAX) filtering the detailed investment graphs dynamically via backend query parameters.
- Implemented grouped sub-pills navigation logic within `PillNav` utilizing GSAP, allowing "Holdings" and "Investments" menus to reside seamlessly beneath a single outer pill container.

### Changed
- Refactored `PillNav` active state to ingest custom background (`activePillBgColor`) and text (`activePillTextColor`) props, replacing the legacy subtle dot visual indicator with highly visible active pill styling.
- Extracted `PillNav` loop mappings to fully support deeply nested grouped pill architectures across both desktop and mobile dropdown views.
- Updated FastAPI backend `market.py` endpoints to query dynamically from `LedgerItem` JSON attributes payloads rather than extracting from hardcoded constant arrays.
- Extended the geometric brownian motion price history generation in `market.py` from 90 to 730 days to natively support 1Y and YTD chart scopes.

### Fixed
- Resolved `framer-motion` invalid HTML wrapper anomalies triggering hydration warnings within nested `<AnimatePresence>` `<tr>` structures in `InvestmentsTable.jsx`.

## [0.5.0] - 2026-03-17
### Added
- Added a dedicated "Holdings" routed page (`/holdings`) for listing and managing individual financial ledger items.
- Implemented `PUT` and `DELETE` endpoints alongside schema validations for `/api/ledger/{item_id}` to support inline entry modifications.
- Integrated `framer-motion` layout animations enabling seamless shared-ID transitions migrating between the Dashboard Pie Chart and Holdings page.
- Updated backend `seed.py` to synthetically distribute historical `created_at` payload dates (spanning over 5 years) to test time-series visualizations.

### Changed
- Migrated monolithic frontend state architecture into a dedicated React Router DOM configuration splitting `Dashboard.jsx` and `Holdings.jsx` views.
- Overhauled `InvestmentGraph` Cartesian logic to aggregate true point-in-time values evaluating balances bounded strictly prior to corresponding `created_at` item dates.
- Filtered default `InvestmentGraph` widget on Dashboard to strictly isolate and plot `'INVESTMENT'` asset classes (ignoring disparate categories).

## [0.4.1] - 2026-03-16
### Added
- Implemented `/api/ledger/reset` development endpoint to truncate current ledger entries and cleanly regenerate the initial database seed state for rapid testing.

## [0.4.0] - 2026-03-16
### Added
- Implemented `LedgerItem` backend architecture to track detailed assets and liabilities utilizing a polymorphic JSON attributes schema.
- Configured FastAPI `lifespan` hook to auto-seed dummy data on container startup.
- Implemented `AddItemModal` — a multi-step modal driven by a `Stepper` component for guided Asset and Liability entry, including base type selection, category selection, and dynamic detail forms.
- Added `ValidatedInput` and `ValidatedSelect` components providing inline error display and numeric-only input enforcement.
- Added `PillNav` navigation bar at the top of the dashboard utilizing GSAP animations, including placeholder routes for Ledger, Analytics, Goals, and Settings.
- Added a `tests/frontend/` directory structured to mirror `src/` with initial unit and integration test stubs for `AddItemModal`, `Stepper`, and the `api.js` hook.
- Added `.DS_Store` to `.gitignore` to prevent macOS metadata tracking.

### Changed
- Consolidated all `Asset` schemas, models, and routes into the unified `LedgerItem` subsystem.
- Refactored frontend state bindings (`useMarketData`, `App.jsx`) to map the new polymorphic `LedgerItemType` enumerators natively.
- Refactored `useMarketData` hook to expose a `refresh()` function, enabling post-submission dashboard updates without a full page reload.
- Updated `App.jsx` to consume `refresh()` via the `AddItemModal` `onSuccess` callback.
- Relocated the "Add Item" action to the dashboard header area.
- Repositioned dropdown arrow in `ValidatedSelect` to render within the select bubble.

### Removed
- Deleted deprecated `/api/assets` endpoints, schemas, and legacy data structures.
- Purged all `.pytest_cache` and `__pycache__` artifacts utilizing a strict root `.gitignore`.
- Deleted orphaned `src/frontend/src/lib/utils.js` (`cn()` Tailwind helper — never imported).
- Deleted stale `src/backend/test.db` SQLite artifact.
- Deleted redundant root-level `package.json` and `package-lock.json`.
- Deleted `src/frontend/README.md`, superseded by `docs/README.md`.

## [0.3.0] - 2026-03-15
### Added
- Dockerized the application with isolated `node:20-alpine` and `python:3.13-slim` containers.
- Created a root `docker-compose.yml` for unified hot-reloading local development.
- Added a VS Code Devcontainer configuration (`.devcontainer/devcontainer.json`) for seamless unified development.
- Initialized backend dependency management with `uv` (`pyproject.toml`, `uv.lock`).

### Changed
- Configured backend formatting and linting to utilize `ruff` and `pytest`.

## [0.2.0] - 2026-03-15
### Added
- Integrated `gsap` library into the frontend for advanced timeline and transform animations.

## [0.1.0] - 2026-03-14
### Added
- Created a top-level `src/` directory to cleanly separate application source code from root configuration.

### Changed
- Relocated `/frontend` and `/backend` directories into the root `/src` directory.
- Fixed Python virtual environment absolute paths broken by the directory relocation.

### Removed
- Deleted redundant root-level `node_modules` and `.npm-cache` from the frontend to resolve Vite loader EPERM crashes.
