> **Independent Nimi adaptation** of [kimai/kimai](https://github.com/kimai/kimai)
>
> Nimi maintains this unofficial fork. No upstream endorsement is implied. [Report issues with this version to Nimi](https://github.com/nimiplatform/nimi/issues).
>
> Upstream maintainers are welcome to take over the integration. We honor requests to remove it even when the license allows continued use. [Adaptation policy](https://github.com/nimiplatform/nimi/blob/main/OPEN_SOURCE_ADAPTATIONS.md) · [ecosystem@nimi.ai](mailto:ecosystem@nimi.ai)

# Kimai — Freelance Billable Time Tracker & Timesheet Studio (Nimi Edition)

A local-first freelance time-tracking, project budget, and billing workspace adapted from [Kimai](https://github.com/kimai/kimai) for Nimi (`managed-web` and `web` carriers).

- **Upstream repository**: `https://github.com/kimai/kimai`
- **Upstream baseline**: `v2.76.0` (commit `dcca90f`)
- **License**: GNU Affero General Public License v3.0 (`LICENSE`)

## Highlights

- **Live Stopwatch & Timesheets**: Persistent top stopwatch bar (`HH:MM:SS`) with Customer -> Project -> Activity -> Billable -> Description controls, plus filterable timesheet table with quick restart, edit, duplicate, delete, billed/exported status toggle, and automatic billable revenue calculation.
- **Weekly Calendar & Reports**: Weekly Mon–Sun project hours grid, billable vs. non-billable utilization %, customer/project revenue rollups, hours & money budget burn bars, and CSV/JSON timesheet export.
- **Customers, Projects & Activities**: Full CRUD with color badges, rate precedence (Entry -> Activity -> Project -> Customer -> Default), and dual Hours + Money budgets.
- **On-Demand Nimi AI (`billing_assistant`)**: Parse natural-language work logs into structured timesheet entries with 1-click logging, or turn raw time logs into client weekly status reports and invoice line-item narratives.
- **Cross-App Local Integrations**:
  - **Provides** `io.github.nimiplatform.kimai.timesheets.v1` (`timesheets.list_unbilled`) for InvoiceShelf and other Nimi billing apps.
  - **Consumes** `io.github.nimiplatform.ezbookkeeping.ledger.v1` (`ledger.record_transaction`, `type: 'income'`) to record freelance income in ezBookkeeping.

## Development

```bash
pnpm install
pnpm run dev:renderer
pnpm run test:app
pnpm run build
pnpm run build:web
pnpm run check
pnpm run pack
```
