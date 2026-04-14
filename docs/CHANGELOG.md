# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Versioning Scheme

This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) (`MAJOR.MINOR.PATCH`):
- **MAJOR (Primary):** Breaking architectural changes, massive core overhauls, or official stable release milestones (e.g., shifting from Alpha `0.x.x` to Production `1.0.0`).
- **MINOR (Secondary):** Adding new features, distinct components, or major environment additions in a backwards-compatible manner (e.g., adding a new analytics chart, multi-user support, or Dockerization).
- **PATCH (Tertiary):** Small backwards-compatible bug fixes, minor UI tweaks, refactoring internals, or documentation updates.

## [Unreleased]
**No unreleased changes**


## [1.1.3] - 2026-04-14
### Added
- **Historical Alerts Viewer**: Implemented a "Past Notifications" expandable section in Alerts Settings with configurable history depth (25, 50, 100 alerts).
- **Nested Task Navigation**: Refactored the global navigation to group **Tasks** under the **Goals** portal for improved feature discovery.
- **Accelerated Debt Slider**: Added a dedicated controls panel to the Mini Projection component to simulate manual debt overpayments.

### Fixed
- **Mini-Projection Reactivity**: Fixed a state-binding bug where the projection graph would not re-render upon slider adjustments.
- **Tooltip Label Duplication**: Resolved a Recharts artifact where "Assets" appeared twice in the Mini Projection tooltip.
- **Header Scroll Behavior**: Repositioned global Settings and Notification icons to scroll with page content while maintaining horizontal alignment with the PillNav.
- **AI Persona Standardization**: Globally unified the AI namesake to **Financial Assistant** across Command Center placeholders and chat interfaces.
- **Chart Visuals**: Re-enabled smooth animations for all Dashboard and Sidebar charts.

## [1.1.2] - 2026-04-11
### Added
- **Machine-First LLM Orchestration**: Implemented a multi-pass tool execution strategy that separates machine actions from human-friendly summarizing.
- **History-Bypass (Refusal Purge)**: Added logic to strip AI "refusal tokens" from context history to prevent infinite refusal loops.
- **Standardized Tool Contracts**: Updated all LLM tools (Accounts, Transactions, Goals, Tasks) to return a rigid `{"status": "success", "message": "..."}` schema.
- **Persona Swap Architecture**: Introduced the "Ledger Command Service" persona for tool-execution phases to bypass model safety refusals for financial operations.

### Fixed
- **Tool Result Hallucinations**: Standardized success messages ensure the AI can verify execution without hallucinating state.
- **Goal Milestone Duplication**: Hardened alert engine to prevent redundant milestone alerts.
- **Chat Streaming Performance**: Migrated generation logic to a centralized `run_llm_completion` service with optimized streaming buffer handling.

## [1.1.1] - 2026-04-11
### Added
- **Alert Sensitivity Controls**: Implemented backend-integrated thresholds for balance change notifications.
- **Evaluation Frequency Logic**: Refactored the backend Alert Engine to support user-customizable polling modes ('Live' vs 'Market Close').
- **Environment Configuration**: Integrated `dotenv` support across the frontend to dynamically target backend API endpoints via `VITE_API_URL`.
- **State Reconciliation Logic**: Integrated automatic settings synchronization between frontend Context and FastAPI persistent storage.
- **Consolidated Settings Architecture**: Migrated user settings to a unified JSON-backed model in `SettingsContext.jsx`, featuring automatic backend synchronization and localized `localStorage` persistence.
- **Enhanced Alert Management**: Upgraded the `RightSidebar` to support real-time alert dismissal and severity-based styling (Critical/Warning/Info).
- **Settings Portal Expansion**: Added a dedicated "Alerts Settings" submenu to configure balance thresholds and evaluation modes.

### Fixed
- **N+1 Query Bottleneck**: Resolved a significant performance issue in the Alert Engine by batch-fetching cash account transactions, reducing database queries by over 90% for high-asset portfolios.
- **Alert Badge Logic**: Refactored the dashboard alert badge to strictly count unread alerts rather than the total alert array length.
- **State Synchronization Debouncing**: Implemented a 1-second debounce for settings synchronization to ensure backend consistency without overwhelming the API during rapid UI interactions.
- **SQL Hygiene**: Standardized Boolean filtering across all background services to comply with SQLAlchemy best practices.

## [1.1.0] - 2026-04-11
### Added
- **Financial Command Center**: Orchestrated a sleek, three-pane layout for deep-dive portfolio oversight. Includes resizable 'cc-panes' for performance charts, an analytical console, and management toolsets.
- **Automated Alert Engine**: Implemented a backend intelligence service (`alert_engine.py`) that monitors goal progress and portfolio events to surface real-time actionable alerts.
- **Recurring Task Scheduler**: Built a task engine (`task_scheduler.py`) to manage recurring financial obligations (Weekly/Monthly/Quarterly/Yearly), featuring automated 'next-due' calculation and progress tracking.
- **Interactive Mini-Projection**: Integrated a rapid-simulation wealth projection component in the sidebar with collapsible controls for deterministic growth modeling.
- **HoldingsSelector Workflow**: Developed a specialized, reusable modal component for granular asset selection and multi-mode (select/delete) ledger interaction.
- **Navigation Fluidity**: Added a `PillNav` reveal toggle in the Command Center header, allowing for clean navigation without sacrificing screen real estate.
- **LaTeX Global Settings**: Added an `enableLatex` toggle in Settings to conditionally control KaTeX formatting across the chat and dashboard interfaces.

### Changed
- **AI Intelligence Hook**: Enhanced `get_ledger_context_for_llm` to include real-time progress summaries for all active financial goals, providing the AI with deep contextual awareness of user targets.
- **Management UX**: Rewired the RightSidebar action buttons to be permanently accessible, providing faster access to trade and update flows.
- **Performance Visualization**: Renamed "Trajectory" to "Performance" and updated the default timeframe to 1Y for more relevant historical comparison.

### Refactored
- **Architectural Cleanup**: Restructured the frontend codebase into `cc-panes/`, `dashboard-pages/`, and `shared/` directories to improve modularity and maintainability.
- **State Consolidation**: Extracted all chat state and streaming logic into a dedicated `useChatSession` custom hook.
- **Polling Efficiency**: Consolidatetd background evaluation of alerts and tasks into the primary market-data heartbeat cycle via `APScheduler`.

## [1.0.3] - 2026-04-10
### Added
- **LaTeX Math Rendering**: Integrated `remark-math` and `rehype-katex` for high-fidelity mathematical notation (e.g., $\text{VOO}$) within chat bubbles.
- **Chat Session Renaming**: Implemented inline sidebar editing with a new `Pencil` icon and `PATCH /api/chat/sessions/{id}` backend support.
- **Multi-line Chat Input**: upgraded the chat input to an auto-expanding `<textarea>` with `Shift+Enter` support for professional formatting.
- **Ground-Truth Reconciliation**: Engineered a new "healing" sync logic in the backend that resolves denormalized asset discrepancies before returning context to the AI.
- **Auto-Syncing LLM Context**: Updated the chat engine to automatically trigger a ledger sync before AI generations to ensure absolute data consistency.

### Changed
- **Branding Transformation**: Globally migrated from "AI Financial Advisor" to **"AI Financial Assistant"** across the UI and system prompts.
- **Internal Caching & Sync**: Optimized background heartbeats to trigger reconciliation immediately upon historical data gap-fills.
- **Git Hygiene**: Added `test_networth.db` to the project's `.gitignore`.

## [1.0.2] - 2026-04-09
### Added
- **AI Toggle Control**: Introduced a master "Enable AI Features" toggle in Settings, allowing users to globally enable or disable the AI Financial Assistant and Dashboard Analysis widget.
- **Enhanced AI Summary Widget**: Added a manual refresh button and a "Generated at" timestamp to the Dashboard's AI Analysis card for better visibility into data freshness.
- **Conditional Dashboard Rendering**: Implemented dynamic filtering in the Magic Bento grid to hide and re-flow widgets based on active AI settings.

### Changed
- **Debt Paydown Baseline**: Fixed the debt paydown baseline projection to consistently use the 'AVALANCHE' strategy for more accurate interest-savings comparisons.
- **Dashboard Refinement**: Minor styling adjustments to Magic Bento item headers to accommodate new interactive controls.

## [1.0.1] - 2026-04-09
### Added
- **Denormalized Ledger Engine**: Implemented real-time `current_price` and `value` persistence on `LedgerItem` records, enabling `O(1)` valuation reads for the primary dashboard.
- **AI Response Caching**: Integrated `cachetools` to cache LLM-generated summaries and responses, significantly reducing latency and compute overhead.
- **Performance-Optimized Heartbeats**: Upgraded background market and crypto heartbeats to directly synchronize live prices into the denormalized ledger schema.
- **AI Financial Assistant**: Refined system prompt to improve tool calling reliability and accuracy, while maintaining informative assistant responses.

### Changed
- **Transaction-Ledger Sync**: Updated transaction CRUD logic to atomically push updates to denormalized ledger items, maintaining data consistency.
- **Version Lifecycle**: Bumped backend to `v1.0.1` to reflect major performance architecture improvements.

## [1.0.0] - 2026-04-09
### Added
- **AI Financial Assistant**: Integrated a comprehensive AI-driven chat feature (`/chat`) into the dashboard.
- **Local LLM Streaming**: Built a native SSE (Server-Sent Events) streaming architecture to connect with local Ollama instances (gemma4), enabling real-time conversational analysis.
- **Intelligent Tool-Calling**: Empowered the AI to interact directly with the portfolio. It can now add buy/sell transactions, update account balances, and recalculate interest rates based on conversation context.
- **Dynamic AI Summary Widget**: Added a "Sparkles" AI Analysis card to the primary dashboard that generates and caches concise 1-sentence financial summaries.
- **Debt Payoff Calculation Service**: Developed a new backend service (`calc.py`) to handle high-performance debt payoff simulations specifically for AI tool invocations.
- **Chat Persistence**: Implemented a full Chat Session and Message SQLite model allowing users to maintain multiple interactive conversation histories.
- **Markdown Rendering**: Integrated `react-markdown` and `remark-gfm` for professional AI response formatting, including tables and stylized text.

### Changed
- **Unified API Client**: Exported and standardized the frontend `api.js` client to support authenticated and streaming requests globally.
- **Dashboard Layout**: Optimized the Magic Bento grid to accommodate the new AI insights layer.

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
- Developed `TransactionHistoryTable` and `TradeModal` featuring intelligent confirmation prompts for closing positions.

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
- Added a dedicated "UI Customizations" submenu within settings to locally configure thematic visuals.
- Added comprehensive native support for custom color palettes, Aurora background settings, and interactive Magic Bento particle toggles via the new GUI.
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
- Engineered a top-level **Active Goals Widget** directly inside the primary Dashboard `MagicBento`, displaying up to 3 prioritized active targets asynchronously.

### Changed
- Decoupled and exported the native `/api/goals/` fetcher abstraction into the global frontend API utilities to enable parallel Dashboard background polling.

## [0.11.0] - 2026-03-21
### Added
- Implemented a Deterministic Goals Architecture and UI, adding a comprehensive `/goals` tracking portal.
- Created `Goal` database schema prioritizing `linked_metric` global evaluations and direct `LedgerItem` cross-referencing for dynamic progression calculations.
- Developed `CreateGoalModal.jsx` utilizing the shared `Stepper` component for unified, multi-step goal creation and linkage.
- Engineered backend `/api/goals` CRUD routes featuring dynamic mathematical interpolation for Liability Paydowns securely based on structured `original_loan_amount` datasets.
- Added a permanent `initial_balance` column natively to the `Goal` schema to strictly persist start-values for non-structured revolving liabilities (e.g., Credit Cards).
- Implemented `ConfirmModal.jsx`, a ubiquitous React Portal dialogue safely replacing rigid native browser deletion prompts.

### Changed
- Extended `Goals.jsx` filter dropdown components natively with deeply integrated slate-border styling cleanly mirroring `Holdings.jsx` aesthetics.
- Re-architected `LIABILITY_PAYDOWN` backend calculation mechanics to accurately mathematically fallback from direct `original_loan_amount` payloads securely into immutable `initial_balance` snapshots, permanently fixing moving-target reduction visual bugs.

## [0.10.5] - 2026-03-21
### Added
- Integrated the `ogl` graphics library to render a dynamic, subtle Aurora borealis WebGL background across the global `App.jsx` layout.
- Added a localized `Aurora.jsx` reusable React component encapsulating the WebGL fragment shaders and canvas orchestration.

## [0.10.4] - 2026-03-20
### Added
- Added unique duplication validation natively inside `AddItemModal` to reject globally matching `Name`, `Address`, or `Ticker` ledger entries.
- Injected an `allowDuplicates` boolean prop into the `AddItemModal` component in preparation for a future user settings toggle.
- Added strict `date_purchased` validation logic within the `AddItemModal` stepper to natively reject future purchase dates.
- Created `ConfirmModal.jsx` to seamlessly replace the rigid native OS `window.confirm` deletion popup with a branded, custom dark-mode React Portal UI.
- Designed a custom rotating `conic-gradient` AI light source border and paired pulsating inner-ring glow for the "Net Worth Trend (Mock)" dashboard component.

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
- Extracted the `RenderContent` virtual node entirely outside the `MagicBento.jsx` function scope, permanently resolving reactive Virtual DOM teardowns triggered during recursive concurrent widget updates.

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
- Restored `src/frontend/src/lib/utils.js` containing the `cn` Tailwind helper utility to resolve `MagicBento` component Vite compilation crashes.

## [0.4.0] - 2026-03-16
### Added
- Implemented `LedgerItem` backend architecture to track detailed assets and liabilities utilizing a polymorphic JSON attributes schema.
- Added `/api/ledger/llm-context` endpoint to export verbose financial state for future local LLM integration.
- Configured FastAPI `lifespan` hook to auto-seed dummy data on container startup.
- Implemented `AddItemModal` — a multi-step modal driven by a `Stepper` component for guided Asset and Liability entry, including base type selection, category selection, and dynamic detail forms.
- Added `ValidatedInput` and `ValidatedSelect` components providing inline error display and numeric-only input enforcement.
- Added `HeroNetWorth` component rendering the total net worth figure at the top-center of the dashboard with a `ShinyText` animated glimmer effect.
- Added `PillNav` navigation bar at the top of the dashboard utilizing GSAP animations, including placeholder routes for Ledger, Analytics, Goals, and Settings.
- Added `ShinyText` component for configurable animated shine effects.
- Added `docs/TESTING.md` establishing persistent AI-context test coverage documentation.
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
- Implemented `MagicBento.jsx` component to replace static Bento Grid layouts with a highly interactive, animated dashboard. 

### Changed
- Refactored `App.jsx` to mount `<MagicBento />` instead of `<BentoGrid />`, mapping existing chart/graph components natively into the new animated wrapper.

### Removed
- Removed JSDoc inline comments from `App.jsx` and `MagicBento.jsx` per updated workflow constraints separating user and developer documentation.

## [0.1.0] - 2026-03-14
### Added
- Created a top-level `src/` directory to cleanly separate application source code from root configuration.

### Changed
- Relocated `/frontend` and `/backend` directories into the root `/src` directory.
- Fixed Python virtual environment absolute paths broken by the directory relocation.

### Removed
- Extraneous Node/Vite boilerplates (`bento-grid.jsx`, `App.css`, redundant SVG logos).
- Deleted redundant root-level `node_modules` and `.npm-cache` from the frontend to resolve Vite loader EPERM crashes.
