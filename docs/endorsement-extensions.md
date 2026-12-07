# Endorsement Extensions

Run `supabase/endorsement_extensions_2026_12_07.sql` in the Supabase SQL Editor after the commission-adjustments migration, then deploy the app changes. This adds only the nullable `policy_endorsements.extension_end_date` column and replaces the endorsement-save function. No existing records, commission rows, statements or policy expiry dates are rewritten. It is safe to run the migration again.

For an extension, enter its new end date in **Extension End Date** using dd/mm/yyyy. Leave it blank for other endorsements. Existing descriptions cannot safely be interpreted as dates: enter the end date once on the existing extension, reopening it as Pending first if settled.

Validation includes the policy start and the latest of the policy expiry and all this policy's extension ends. The proposed extension is included when saving it; the previous version of an edited extension is excluded. Shortening an extension cannot strand another endorsement outside the term. Both pending and settled extensions count, matching the existing treatment of pending endorsements in current premiums.

A settled endorsement is locked until **Reopen as Pending** is saved. This changes settlement status only, keeps the same endorsement ID and writes history. Edit the pending endorsement, then select Settled and save. Commission payment status and statement links are independent of endorsement settlement: reopening/re-settling does not reset or recalculate them. A premium change still requires the existing explicit keep/update decision, and paid commission rows remain protected.

Tests: run `tests/policy-accuracy.test.mjs` with `KOVER_PGLITE_MODULE` pointing to a PGlite installation. The isolated database tests cover the example 23VKK0087027-02, both boundaries, rejection after 13/01/2027 on add/edit, cross-policy isolation, extension shortening, settled locks, reopen/edit/re-settle, history and migration preservation/reruns.
