# AI-assisted development

## Summary

I used Claude (Anthropic) throughout the assessment in a structured, stage-by-stage workflow. Rather than letting AI steer the system or relying on unverified code generation, I acted as the technical lead and architect of the process: I set the architectural priorities, production constraints, and quality bar, approved the design plan and assumptions upfront, drove implementation stage by stage, resolved conflicts between parallel implementations, and verified every deliverable on my own machine before accepting it[cite: 3].

Claude worked as an implementation and analysis assistant under my direction: proposing options and trade-offs, drafting code, tests, and documentation in bounded steps, helping uncover edge cases, and running checks that I then independently verified[cite: 3].

| Area                                 | My role (Architecture, Direction & Verification)                                                                                                                                                                                                                                       | Claude's role (Drafting & Exploration)                                                                                                                                         |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Architecture & scope**             | Set the engineering priorities upfront—multi-instance behavior, restarts, background processing, concurrency, ACID guarantees, indexing, sharding trade-offs, and regression risks—and approved the plan and documented assumptions (47 in total) before implementation began[cite: 3] | Structured options and trade-offs (database choice, outbox vs. broker, scheduler vs. timers/TTL, partial vs. compound indexes) and drafted ADR and assumption records[cite: 3] |
| **Stage-by-stage delivery**          | Orchestrated the build in bounded stages (scaffold, domain core, orders API, payments and refunds, worker, frontend), defined acceptance behavior and test requirements per stage, and committed/pushed each stage[cite: 3]                                                            | Generated stage code, test files, configuration, and initial documentation drafts within each scoped step[cite: 3]                                                             |
| **Test strategy & edge cases**       | Required test cases and bug reports as part of the engineering deliverable and insisted on proving test effectiveness rather than counting passing lines[cite: 3]                                                                                                                      | Helped map race conditions, retries, crash recovery, expiry boundaries, and idempotency scenarios into tests and mutation checks[cite: 3]                                      |
| **Validation & conflict resolution** | Executed typechecks and test suites locally (including on a clean clone), rejected unverified status claims, and made final architectural calls when implementations or test assumptions conflicted[cite: 3]                                                                           | Surfaced edge cases, refined test isolation, and updated code/tests according to my decisions[cite: 3]                                                                         |

## Architectural Direction & How I Led the Process

- **Architecture-first gating:** I started by framing the problem through system design and business constraints—asking for architectural trade-offs around storage, indexes, ACID transactions, sharding readiness, and failure modes before writing application code[cite: 3]. Implementation only proceeded after reviewing the staged plan, assumptions (`docs/assumptions.md`), and decision records (`docs/decisions.md`)[cite: 3].
- **Bounded, testable increments:** Every stage had a clear functional scope and test bar, ending in a verified run and Git commit before moving forward[cite: 3].
- **Architecture and trade-off decisions I drove or approved:**
  - **Concurrency & atomicity:** Enforcing atomic state transitions, stock/coupon reservations, and transactional outbox writes so concurrent checkouts, retries, and expirations do not corrupt state or double-apply side effects[cite: 3].
  - **Environment pragmatism over cleverness:** When a partial index design using `$in` ran into MongoDB version compatibility constraints across reviewers' environments, I accepted moving to a compound index and recording the deviation explicitly (ADR-05, ADR-09)[cite: 3].
  - **Resolving implementation drift cleanly:** When a separate worker implementation and outdated tests introduced six failures across three files, I rejected adding compatibility shims—which would have masked contract divergence and tested wrappers instead of real code—and kept a single canonical worker implementation with full scenario coverage and clean removal of obsolete tests[cite: 3].
  - **Zero tolerance for unverified claims:** When a status report did not match actual files and test counts in the repository, I treated it as unverified and checked the repo directly[cite: 3].
- **Deep comprehension over black-box output:** I asked for full architectural walkthroughs of the system so I can reason about and defend every mechanism independently—conditional updates vs. locks (ADR-03), outbox delivery guarantees via lease, fencing tokens, and deduplication keys (ADR-04, ADR-15), read-time and scheduler-driven expiry (A24), per-line discount vs. order-level VAT rounding (A9), and simulated vs. production boundaries (`docs/architecture.md`, `docs/production-readiness.md`)[cite: 3].

## Representative Prompts & Architectural Adjustments

1. **Initial Architecture & Planning Prompt**
   - _Goal:_ Frame the assignment from both a senior architect perspective (storage, indexes, ACID, sharding, regression risks) and a business analyst perspective (evolving product needs and test strategy)[cite: 3].
   - _Result:_ Established the phased roadmap, `docs/assumptions.md`, and `docs/decisions.md` prior to implementation[cite: 3].

2. **Payments & Refunds Domain Prompt**
   - _Goal:_ Specify behavior and tests for payments and refunds—state machine and conditional updates via `sourceStatusesFor`, payment records, completed-orders counter, outbox event without worker coupling, pay-vs-expire race, idempotent repeat payment (A26), `409` after expiry, and `409` / single stock restoration on double refund[cite: 3].
   - _Adjustment during validation:_ The initial pay-vs-expire race test did not create true transaction overlap and only observed expiry wins across 25 runs; it was reworked so transactions overlap and both outcomes (`paid` and `expired`) are exercised and observed[cite: 3].

3. **Test Effectiveness & Mutation Verification**
   - _Goal:_ Verify that tests actually catch real regressions rather than passing by accident[cite: 3].
   - _Adjustments & findings (documented in `docs/qa/bug-reports.md`):_ Over 25 targeted mutations were tested[cite: 3]. A frontend test that still passed after removing the target behavior due to background polling was isolated from polling[cite: 3]. UI test authoring also exposed real UX defects (quantity input clearing/re-typing, concatenated button accessible label, and native browser validation overriding app validation)[cite: 3]. When a mutation script split on `=>` inside arrow functions and produced invalid mutants, I caught the flaw, had the script fixed and re-run, and documented the issue transparently[cite: 3].

## Independent Verification & Boundaries

- **Clean-clone verification:** I independently ran `npm run typecheck` and `npm test` on a clean clone of the repository, verifying all 21 test files and 304 tests pass against a real MongoDB replica set rather than relying on mocks or assistant summaries[cite: 3].
- **Honest boundaries:** Because AI generated a substantial share of the code and tests, my architectural oversight, code inspection, mutation checks, and local test runs—not blind trust—are what validate the solution[cite: 3]. No sensitive or personal data was shared in prompts[cite: 3].
