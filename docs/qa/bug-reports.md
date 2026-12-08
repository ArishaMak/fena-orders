# Defects and test-quality findings

Everything below was found during development of this repository. For each item: how it was found, root cause, fix, and the test that now guards it. Severity is the impact it would have had in production.

No business-logic defect in the backend has been found by the tests so far; the backend was built test-first and verified by mutation (deliberately breaking the code and checking that tests fail). The findings are therefore about **test quality** and **user experience**, which is where the mutation and UI-level checks were most useful.

| ID | Area | Severity | Found by | Status |
|---|---|---|---|---|
| BUG-001 | Test quality: pay-vs-expire race test | High (false confidence) | Mutation check + outcome distribution | Fixed |
| BUG-002 | UI: quantity field could not be cleared and retyped | Medium | Writing the UI test for the cart | Fixed |
| BUG-003 | UI/a11y: "Remove" buttons had a glued accessible name | Medium | UI test (`getByRole`) | Fixed |
| BUG-004 | UI: native browser validation hid the app's own message on sign-in | Low | UI test | Fixed |
| BUG-005 | Test quality: stale-page payment test did not isolate the code path | Medium (false confidence) | Mutation check (mutant survived) | Fixed |

---

## BUG-001. The pay-vs-expire race test never raced

**Where:** `tests/integration/orders.payments.test.ts` (race: pay vs expire).
**Symptom:** The test passed, but printing the outcomes over 25 rounds showed `{ paid: 0, expired: 25 }`: the payment lost every time.
**Root cause:** The payment request performs several reads before its transaction, so the scheduler's transaction, started at the same moment, always committed first. The two transactions never overlapped; the test could not detect a broken conditional update on the "payment wins" side.
**Fix:** The scheduler side starts 0 to 14 ms after the payment so the transactions genuinely overlap. Distribution is now about 34 to 38 paid / 10 to 14 expired out of 48 rounds, and the invariants (exactly one winner, side effects match the winner) are checked in every round. The full-stack version (`worker.expiry.test.ts`) uses separate clocks for API and scheduler and reports 30 / 10 out of 40.
**Guard:** Mutation "status guard removed from the conditional update" fails both race tests.
**Lesson:** A passing concurrency test proves nothing until you have seen both outcomes occur.

## BUG-002. Quantity field could not be cleared and retyped

**Where:** product card and cart quantity inputs.
**Symptom:** Clearing the field immediately re-inserted `1`, so typing `2` produced `12`.
**Root cause:** The input was fully controlled and normalised on every keystroke (empty becomes 1).
**Fix:** `QuantityInput` keeps a text draft, commits every valid number immediately (clamped to 1..99) and normalises only on blur.
**Guard:** UI test "adds products, lets you clear and retype a quantity" and the cart reducer unit tests.

## BUG-003. "Remove" buttons announced as "RemoveCorner Sofa"

**Where:** cart table.
**Symptom:** The accessible name was built from the visible word and a visually hidden product name that were concatenated without a space; assistive technology could read it as one word. A test looking the button up by role and name failed.
**Fix:** An explicit `aria-label="Remove <product>"`.
**Guard:** UI cart test queries the buttons by accessible name.

## BUG-004. Native validation suppressed the app's own error message

**Where:** sign-in form (`type="email"`).
**Symptom:** Typing a malformed email and pressing Continue showed the browser's native bubble (or, in tests, nothing), never the application's accessible `role="alert"` message.
**Fix:** `noValidate` on the form; validation is done once, with the shared `emailSchema`, and shown consistently.
**Guard:** UI test "rejects malformed and unknown emails with a clear message".

## BUG-005. Stale-page payment test did not isolate the code path under test

**Where:** `tests/web/shopping-flow.test.tsx`.
**Symptom:** Mutation "no refresh after a rejected payment" survived: the test still passed with the refresh removed.
**Root cause:** Background polling (40 ms in tests) corrected the page anyway, so the test could not tell the two mechanisms apart.
**Fix:** The test mounts the page with polling effectively off (60 s) so only the refresh after the rejected payment can update it, and also asserts the customer-facing message.
**Guard:** The same mutation is now caught.

---

### Process note on tooling

While validating the frontend tests, the mutation script reported three mutants as "survived / no tests". They were invalid mutants produced by the script itself (it split the replacement on `=>`, which also occurs in arrow functions, corrupting the files). They were not counted as results; the script was fixed and the mutants were re-run, after which all were caught. Recorded here because an unexplained "survived" must never be silently read as "covered".
