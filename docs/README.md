# Net Worth Tracker

A comprehensive net worth tracking dashboard with interactive elements, real-time data fetching, and a beautiful UI.

## Core Features

- **Interactive Dashboard**: A reactive "Magic Bento" grid visualizing absolute net worth, granular investment performance graphs, and asset allocation pie charts.
- **Live Stock Tracking**: Automatically synchronizes your investment holdings with real-time market data natively powering live dashboard valuation across intraday and historical timeframes (up to 15 years).
- **Cryptocurrency Tracking**: An independent, round-the-clock synced `/holdings/crypto` dashboard with 24/7 background real-time updates natively powered by `yfinance`, safely isolated from traditional bounded equity schedules.
- **Transaction-Based Ledger**: A robust, atomic tracking system that logs every buy, sell, deposit, and withdrawal event natively. Features a focus-driven UI that unifies selection and expansion for a seamless "one-click" audit trail.
- **Smart Position Archiving**: Assets with zero shares are automatically moved into a "Closed Positions Archive." This keeps your primary holdings view clean while maintaining full access to historical performance and trade records for fully sold assets.
- **Investment Trade Workflow**: Integrated `TradeModal` featuring intelligent confirmation logic that warns you before closing a position or moving it to the archive.
- **Detailed Equities View**: A comprehensive `/holdings/equities` sub-portal featuring dynamic time-framed performance tracking, scalable grouped navigation where assets are intuitively mapped to distinct Brokerage accounts via fully collapsible folder UIs, and inline interactive graphs with adjustable tooltip sorting behaviors.
- **Forecasting & Analytics**: Comprehensive `/analytics` portal featuring time-series net worth projections and a dedicated **Strategic Debt Paydown Engine**.
- **Debt Paydown Engine**: A sophisticated forecasting tool implementing cascaded Snowball and Avalanche strategies. Features true-cost interest tracking, budget-surplus modeling, and **Negative Amortization** warnings to identify growing debt balances.
- **Smart Debt Overview**: Integrated debt table surfacing current balance, APR, minimum payments, and net monthly impact (Principal vs Interest) to provide a clear path to debt elimination.
- **Live Market Syncing**: Real-time data fetching natively operates on a strict, globally synchronized 5-minute background polling schedule, allowing all unified tracking dashboards and individual metrics to auto-refresh seamlessly without user reloading.
- **Financial Goals Tracking**: Establish deterministic financial targets natively. Set specific target balances or structure complex liability paydowns with exact target dates.
- **Dynamic Goal Linkage**: Automatically connect goals directly to live ledger items or globally tracked overarching metrics (Total Assets, Total Liabilities, Net Worth) for native real-time percentage progression tracking.
- **AI Financial Assistant**: An integrated, context-aware AI chat interface (`/chat`) powered by local LLMs (Ollama/gemma). It provides real-time financial analysis, handles natural language queries about your portfolio, and executes complex tool-based actions like adding transactions or calculating optimal debt payoff strategies.
- **Dynamic AI Insights**: A dedicated "AI Analysis" widget on the main dashboard that surfaces real-time, one-sentence financial summaries. Includes a manual refresh control and generation timestamp for up-to-the-minute analysis.
- **Granular AI Controls**: Toggle all AI-powered features (Dashboard summaries and the chat assistant) directly from the Settings portal to prioritize privacy or performance when needed.
- **Dashboard Goals Integration**: A compact, interactive widget natively nested within the Magic Bento grid that isolates and tracks your top active goals alongside live crypto and equity visualizations.
- **Accurate Historical Boundaries**: Mathematical timezone constraints dynamically parse manually entered purchase dates natively across all global assets (including Cash, Real Estate, and Equities), securely mapping comprehensive historical line-graphs directly to accurate local temporal bounds.
- **Detailed UI Customizations**: Configure your ideal digital aesthetic using 'Light' or 'OLED Dark' visual themes. Interactively tweak Magic Bento particle effects, spotlight intensity, and 3D tilt responsiveness straight from the application.
- **Financial Command Center**: A unified, high-performance three-pane interface for total portfolio management. Features interactive performance charts, a dedicated analytical console for deep-dive AI conversations, and real-time management sidebars.
- **Automated Alerts & Recurring Tasks**: Stay on top of your finances with a backend intelligence engine that monitors goal progress and surfaces critical alerts. Includes a dedicated alerts management UI within the Command Center for real-time risk assessment and dismissal.
- **Historical Alert Insights**: Access a detailed audit trail of past notifications via the Alerts Settings portal. Configure history depth to view the last 25, 50, or 100 alerts on demand.
- **Task Center Integration**: Effortlessly manage recurring actions with a dedicated Tasks interface, now conveniently accessible via the nested Goals navigation shortcut.
- **Consolidated User Settings**: A unified settings architecture backed by localized JSON storage and automatic backend synchronization. Manage UI customizations, alert thresholds, and privacy controls from a single, high-performance portal.
- **Interactive Mini-Projections**: Rapidly simulate wealth trajectories with a compact, interactive projection tool. Tweak investment horizons and accelerated debt paydown sliders to see real-time impacts on your long-term growth.

## Getting Started

The most robust way to run the application locally is via Docker, ensuring you have the exact same environment as production.

### Using Docker Compose

To spin up both the FastAPI backend and React frontend simultaneously with hot-reloading:
```bash
docker compose up
```

> **Note:** The backend automatically drops dummy financial values into the SQLite database upon container startup so you can immediately begin interacting with the dashboard and API without manually instantiating accounts.

The application will be available at `http://localhost:5173` and the backend at `http://localhost:8000`. 

### Environment Configuration

The frontend dynamically targets the backend API. By default, it uses `http://localhost:8000`. You can override this by creating a `.env` file in `src/frontend/` and setting `VITE_API_URL`:
```env
VITE_API_URL=http://your-backend-ip:8000
```

### Using VS Code Devcontainers

For an integrated development environment:
1. Open the repository in VS Code.
2. When prompted, click **Reopen in Container** (requires the Dev Containers extension).
3. The container will build automatically, pre-install all Python/Node extensions, and run `npm install` and `uv sync` seamlessly.

## Documentation

For more information on configuring the interactive features (like the Magic Bento dashboard), please see the detailed guides in the `/docs` directory:
- [UI Configuration Guide](docs/ui_configuration.md)
