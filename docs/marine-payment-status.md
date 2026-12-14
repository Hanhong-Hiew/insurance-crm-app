# Marine Payment Status Fix

Run `supabase/marine_payment_status_2026_12_14.sql` in the Supabase SQL Editor before deploying. It installs one function only, with no new tables/columns and no backfill or changes to existing records. The function uses the existing authenticated marine RLS policies.

Monthly payment and commission forms now have independent state and local success/error messages. Explicit submission avoids React resetting status selects to stale defaults. Saved status is controlled, dates use the shared dd/mm/yyyy input, pending saves cannot be submitted twice, errors preserve entries, and successful saves refresh server data. Removed unused duplicate marine date-input code.

The database locks a bill and saves its premium status plus declaration statuses in a single transaction. Partial retains its entered date; Unpaid clears the stored payment date. Commission changes save every commission row and the bill header together. Missing/inaccessible bills, missing commission rows and incomplete updates return errors rather than success. No automatic amount/rate recalculation is added. Amounts remain unchanged; commission unpaid amounts reset to their existing row amounts when marking Unpaid, matching the existing behavior.

Date parsing now validates ISO inputs as strictly as displayed dates, rejecting nonexistent dates such as 31/02/2026.

Verification:
- `tests/marine-payments.test.mjs` tests action validation and error handling; set `KOVER_PGLITE_MODULE` to run isolated PostgreSQL tests for status/date persistence, declaration synchronization, mark/unmark commission, RLS and missing rows, migration reruns, and rollback on forced failures in both payment paths.
- `tests/marine-payments-ui.test.mjs` exercises the actual React forms in an isolated browser with stubbed server actions, including success, failed-save retention and independent rows. Set `KOVER_PLAYWRIGHT_MODULE` to Playwright's module and optionally `KOVER_BROWSER_EXECUTABLE` to an installed Chromium/Chrome executable.

Partial remains a status, not a payment ledger: this change does not invent an amount received or an outstanding balance. Adding partial-payment amounts would be a separate accounting change.
