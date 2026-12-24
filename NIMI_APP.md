# Kimai — Time Tracking Companion

Kimai Companion is a native Nimi Desktop client connecting directly to your real self-hosted **Kimai 2** server via the official REST API (`/api/timesheets`, `/api/projects`, `/api/customers`, `/api/activities`). Start and stop live timers on your server, review and edit real timesheets, inspect weekly hours and project budget burn, run an on-demand **AI Timesheet & Billing Assistant**, and export strictly verified server-backed income to **ezBookkeeping**.

## First Steps

1. **Generate a Kimai API Token** — In your Kimai 2 web console, open your user profile → **API access** and create a Bearer API token (or prepare your legacy `X-AUTH-USER` and `X-AUTH-TOKEN` credentials).
2. **Connect your Kimai server** — Launch Kimai Companion, enter your Kimai 2 server URL and API token, click **Test Connection** to verify `/api/version` and `/api/users/me`, then click **Connect Kimai Server**.
3. **Track real time** — Start/stop live timers directly against `/api/timesheets` and `/api/timesheets/{id}/stop`, or log and edit completed timesheets, weekly calendar views, and project summaries.

## Zero Demo Data & Verified Ledger Export Guard

- **Honest disconnected startup** — Kimai Companion contains zero seeded demo clients or fictional timesheets. Until you connect a real Kimai 2 server, only the server connection screen is shown.
- **Strict `ezBookkeeping` isolation** — Recording income into `ezBookkeeping` (`ledger.record_transaction`) is guarded by a fail-closed provenance check (`validateVerifiedKimaiLedgerSource`): every included timesheet MUST originate from the currently connected live Kimai 2 server with a verified positive integer `serverId` and matching `sourceOrigin`. Unverified, local-only, or disconnected entries are always blocked before invoking Nimi Runtime.
- **Cross-app `timesheets.list_unbilled` provider** — Runs inside the Electron main process, queries live `/api/timesheets?exported=0&billable=1` from your connected Kimai 2 server, and fails closed (`KIMAI_NOT_CONNECTED`) when disconnected.

## Optional AI Timesheet & Billing Assistant (Nimi Runtime)

Click **AI Assistant** whenever you want on-demand help from your Nimi Runtime `billing_assistant` (`text.generate`) slot:

- **Parse Work Log** — Turn natural-language work notes into structured timesheet drafts mapped to your real Kimai customers, projects, and activities before logging them to your server.
- **Client Report & Invoice Copy** — Draft weekly status updates or invoice line-item narratives grounded strictly in your real connected Kimai server entries.

## Data & Privacy

- Your Kimai API token is encrypted using Electron `safeStorage` inside `kimai-companion/connection.json` (`0600` permissions) and never leaves the Electron main process. If OS encryption is unavailable, the token remains strictly in memory for the current session.
- All Kimai REST calls flow through the origin-allowlisted main-process proxy (`kimai-companion/proxy-allowlist.json`), which blocks administrative user/team/plugin mutations and requires explicit confirmation for destructive timesheet deletion.
- Revoking or switching your Nimi session immediately aborts in-flight AI streams and clears AI outputs while keeping your Kimai server connection intact.

## Limitations

- Requires a reachable Kimai 2 instance with REST API access enabled.
- User administration, team permissions, customer/project/activity deletion, and PDF invoice generation remain in the Kimai 2 web interface.

## Help & Upstream Project

- Kimai Companion issues: [Nimi Issues](https://github.com/nimiplatform/nimi/issues)
- Upstream Kimai 2 project (AGPL-3.0-or-later): https://github.com/kimai/kimai
- Kimai REST API documentation: https://www.kimai.org/documentation/rest-api.html
