# Kimai

Track billable hours, project budgets, weekly timesheets, and freelance revenue in one fast, private, local-first studio.

## What you can do today

- **Run a live stopwatch from anywhere**: Pick a Customer, Project, Activity, Billable flag, and work description in the persistent top stopwatch bar to track live `HH:MM:SS` sessions that survive page reloads, then stop and log with one click—or discard anytime.
- **Manage and filter your Timesheets**: Review every logged session with automatic rate precedence (Entry -> Activity -> Project -> Customer), billable amount math, quick restart, edit, duplicate, delete, billed/unbilled status toggling, and filters by date range, customer, project, billable flag, exported status, or search text.
- **Inspect Weekly Calendar & Revenue Reports**: View your Monday–Sunday hours matrix grouped by project against your weekly target, check billable vs. non-billable utilization %, monitor customer and project revenue summaries, and export filtered logs to CSV or JSON.
- **Track Customers, Projects, Budgets & Activities**: Add and edit freelance clients, hourly rates, currencies, color badges, global or project-specific activities, and dual **Hours Budget** and **Money Budget** progress bars with automatic 80% warning and over-budget indicators.
- **Use the AI Timesheet & Client Report Assistant on demand**:
  - **Parse Natural-Language Work Logs**: Paste notes such as *"Spent 2.5h today refactoring Acme API auth and 45m on client sync"* to generate structured, editable timesheet entries mapped to your customers, projects, and activities, ready to save with one click.
  - **Draft Client Weekly Reports & Invoice Narratives**: Turn raw time logs into polished weekly client status updates or invoice line-item copy grounded directly in your recorded hours.
- **Connect with your other Nimi finance apps**:
  - **Share unbilled hours with InvoiceShelf**: When connected in Nimi, Kimai passively provides `Kimai · Billable Timesheets` (`timesheets.list_unbilled`) so invoicing apps can read unbilled billable entries grouped by customer and project.
  - **Record Income in ezBookkeeping**: Click **Record Income in ezBookkeeping** to log reviewed freelance revenue directly as an income entry in a running ezBookkeeping ledger.

## Setup and sign-in

- No sign-in or Nimi PC connection is required to run the live stopwatch, log and filter timesheets, view weekly calendars and reports, manage customers/projects/activities, or export CSV/JSON files.
- Connecting to Nimi PC is requested only on demand when you run the **AI Timesheet & Client Report Assistant** (`billing_assistant` text slot) or click **Record Income in ezBookkeeping**. Model configuration lives in Nimi Center, and cross-app integration permissions are managed under Nimi Home Integrations.

## Data and storage

- Customers, projects, budgets, activities, timesheet entries, active timer state, and preferences are stored locally in your browser's `localStorage` so your timesheet studio works offline and stays on your device.
- No self-hosted PHP server, external database, telemetry, or third-party account is required.
- When you run the AI assistant or record income in ezBookkeeping, only the submitted work notes, selected timesheet summary, or reviewed income record is sent through your chosen Nimi Runtime model or local integration partner.

## Limits and help

- Always review AI-parsed durations, project assignments, and client report narratives before logging hours or billing a customer.
- Recording freelance income in ezBookkeeping requires ezBookkeeping to be open in Nimi with integration permission granted, and reading unbilled hours from another app requires granting permission for `Kimai · Billable Timesheets`.
- Adapted from the AGPL-3.0-licensed [Kimai](https://github.com/kimai/kimai) project by Kevin Papst and contributors. Report Nimi adaptation issues at [nimiplatform/kimai](https://github.com/nimiplatform/kimai/issues).
