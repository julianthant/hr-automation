# HR Automation

HR Automation helps UC San Diego HR staff look up employees, onboard new hires, process
separations and review scanned forms from one Windows dashboard.

For a separation, you enter a Kuali document number. The app reads the form, looks up the job
in UCPath and checks the timecard in Kronos. If a lookup points to a different employee ID,
the run pauses so you can review the match.

![The Kuali queue shows six completed dry runs. The selected run shows the last day worked, separation date and a log ending before submission.](docs/showcase/separations.png)

*This example uses invented names, documents and log entries. Holiday pay explains why the
separation date falls two days after the last day worked.*

## What you can do

| Task | What the app does | What to check |
| --- | --- | --- |
| [Find an employee](docs/workflow/person-lookup.md) | Search UCPath by name or employee ID to check active status. Process EID matches roster entries to hiring transactions. | A transaction can still be waiting for an ID. Resolve name conflicts before using a result. |
| [Onboard a hire](docs/workflow/onboarding.md) | Read the CRM record, download documents, look for an existing employee and start I-9 work when required. | Review possible matches. A transaction number can mean approval is still pending. |
| [Process a separation](docs/workflow/separations.md) | Reconcile dates, check for an existing transaction, submit to UCPath and finalize Kuali. | If the outcome is unclear, check both systems before retrying. |
| [Review scanned forms](docs/workflow/ocr.md) | Extract details from PDFs for emergency contacts, oaths and OnBase imports. I-9 Check compares scanned records with UCPath. | Check the source pages and employee matches before approving updates. Standalone OCR ends without sending records to another workflow. |
| [Update pay](docs/workflow/payroll.md) | Check eligibility for compensation changes, process [work-study requests](docs/workflow/work-study.md), transfer salary costs and update Kronos pay rules. | Confirm the job, dates and applicable rules. The Kronos pay rule workflow has no dry-run check before Save. |

The staged app includes Kronos pay rules. The older [Kronos report downloader](docs/workflow/kronos-reports.md) is available only from source.

**Dry runs can leave changes behind.** A separation dry run skips UCPath submission and Kuali
finalization, but it can fill fields on the open form. A full onboarding dry run can leave a
draft in UCPath. Check the [workflow guide](docs/workflow/README.md) before starting a run.
Cancellation cannot undo a submission.

## Where the data goes

The Windows app opens the dashboard in WebView2. A local server queues work and streams
progress to the dashboard. Workers use Playwright to open university websites in Chromium
with your authorized access.

- The desktop app keeps settings, browser sessions and run history under your Windows account.
  The tracker stores tasks in SQLite and records events and logs in JSONL files.
- In **Settings → General**, choose the workspace for inputs, reports and downloads. Changing
  the workspace leaves earlier files in place. Keep records, screenshots, credentials and
  logs out of Git and public issue reports.
- **OCR sends document content to an external provider.** Depending on the mode, that can
  include page images or an entire PDF. Use only services approved for those records.
  Check the [required inputs and destinations](docs/engineering/desktop-inputs.md) first.

## Get started on Windows

[Release v0.1.0](https://github.com/julianthant/hr-automation/releases/tag/v0.1.0) contains
source code only. It has no Windows installer. The instructions below describe the
`development` branch.

| What you have | Where to start |
| --- | --- |
| A source checkout | Follow the development steps below. The [checkout launcher](windows/README.md#checkout-based-development) needs the repository and Node to stay in place. |
| A staged Windows folder | Keep the application and matching browser folders together. Follow [local staging](windows/README.md#local-staging) to run the app without a checkout. |
| A locally built setup program | The [offline installer](windows/README.md#offline-installer) is unsigned and for evaluation only. Check the source and checksum before use. Read the [migration guide](windows/migration.md) before first launch if you have an older profile. |

The [dashboard checkpoint](docs/engineering/repository-plan.md#step-14c-checkpoint) covers
synthetic browser sessions and workflow imports. Live HR transactions and installation on a
clean Windows PC still need separate verification.

## Build from source

Use Git, x64 Windows, x64 Node.js [26.1.0](.nvmrc) and [npm 11.13.0](package.json).
The desktop host also needs .NET Framework 4.8 and the Microsoft Edge WebView2 Runtime.
In PowerShell, clone the full history and build the dashboard without employee data or credentials.

```powershell
git clone --branch development https://github.com/julianthant/hr-automation.git
Set-Location hr-automation
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run build:dashboard
```

The build writes `dist\dashboard\index.html`. To check it with synthetic data, follow the
[offline dashboard guide](.agents/skills/custom-hr-e2e-test/SKILL.md). See the
[verification commands](AGENTS.md#verification) for the full suite.

For operator use, supply the checkout's local `.env` and required configuration separately.
Run `npm.cmd run setup` to check the environment. **Starting the server can resume queued work.**
Confirm the profile and workspace before running `npm.cmd run dashboard`. Follow
[dashboard operations](docs/guides/dashboard-operations.md) to start, monitor or retry a run.

See the [documentation index](docs/README.md) for operator guides, the
[workspace guide](docs/engineering/workspaces.md) for package ownership and the
[frontend map](docs/engineering/frontend-map.md) for dashboard components.
