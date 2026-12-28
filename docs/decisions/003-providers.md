# 003 · Market providers

**Accepted direction · planned for 3.17.** [Current Local](../ARCHITECTURE.md#lumen-local) uses Yahoo market data and Frankfurter reference rates.

**Context and choice.** Preserve Yahoo as the equity default. Offer Alpaca explicitly for provisional IEX and delayed consolidated SIP. IEX alone can miss trades and delayed SIP alone sacrifices freshness. Default supported crypto pairs to Coinbase with optional Yahoo crypto. Keep Frankfurter for FX with manual rates as an alternative. Never switch silently.

**Consequences.** Replace a provisional five-minute bar only when at least 15 minutes have elapsed since its end and a valid matching SIP bar arrives. For example, 09:30–09:35 Eastern becomes eligible at 09:50. Never downgrade confirmed data. A timestamped last value can inform current display while a missing observation remains null. Keep 15Y available with actual coverage and flag partial valuations. Stage and validate switches before activation. Retain prior source and history on failure or cancellation.

**Daily history.** Retain daily equity and crypto prices for the lifetime of the ledger. The 15Y selector limits display only. Derive weekly and monthly views from daily observations. Intraday expiration is independent. Test that routine pruning preserves daily rows older than 15 years.

**Verify** delay boundaries, missing bars, late corrections, failed switches, partial totals and offline reads with deterministic fixtures. See the [December probe and outstanding checks](../ROADMAP.md#317--market-data-and-currencies) for session timing, adjustments, coverage and distribution rights.
