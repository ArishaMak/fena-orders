# Technical Decisions (ADR)

Each record: **Context**, **Decision**, **Alternatives**, **Consequences**. Status of all records: *Accepted*.

---

## ADR-01. Modular monolith with separate runtime processes

**Context.** The system must run on several instances, with different workloads (HTTP vs background), and survive restarts.

**Decision.** One codebase and one database, three independently runnable processes: `api`, `worker` (outbox consumer), `scheduler` (expiry job). Locally, `worker` and `scheduler` start together from `apps/worker`, but they are separate modules and can be split into two deployments by changing the entry point.

**Alternatives.** Microservices (too heavy for one module, adds distributed-transaction problems); single process with `setInterval` inside the API (breaks with multiple instances, couples workloads).

**Consequences.** API scales by request volume, worker by email volume, scheduler stays small. One deployable artifact keeps ops simple.

---

## ADR-02. MongoDB with a replica set

**Context.** The data is already document-shaped. An order is an aggregate (items, price snapshot, taxes, history) that is read as a whole. Stock reservation, payment and counters must be consistent.

**Decision.** MongoDB (Node driver, no ORM). Run as a single-node **replica set** locally, because multi-document transactions require it.

**Why not PostgreSQL.** It would be an equally valid choice (strong relational integrity, easy reporting). MongoDB was chosen because: the order aggregate maps to one document (one read, no joins), the existing customer and product structures are documents, the environment already has MongoDB, and built-in sharding gives a straightforward growth path.

**Time and memory profile.**
- Read path: one indexed query per order or per customer page; documents are small (typically under 5 KB).
- Write path: single-key atomic operators (`$inc` with a condition) instead of read-modify-write, so no lock waiting.
- Partial indexes keep the scheduler index tiny (only unpaid orders).
- No cache layer needed at this stage.

**Consequences.** Local setup needs a replica set (documented, with `docker-compose.yml` as the easy path). Cross-collection reporting is weaker than SQL; an analytics export would be needed later.

---

## ADR-03. ACID through short transactions and conditional updates

**Context.** Money, stock and statuses must never be inconsistent, even under concurrency.

**Decision.** Two complementary techniques:

1. **Transactions** wrap every state change that touches more than one document.

| Operation | Atomic unit |
|---|---|
| Create order | reserve stock (N products) + redeem coupon + insert order + outbox event |
| Pay (success) | order status + payment record + `completedOrdersCount` + outbox event |
| Expire | order status + return stock + release coupon + `abandonedOrdersCount` + outbox event |
| Refund | order status + refund record + return stock + outbox event |

2. **Conditional (compare-and-set) updates** decide who wins a race. Examples:

```js
// Stock: succeeds only if enough stock (or backorder allowed). No read-before-write.
products.updateOne(
  { _id, $or: [{ inStock: { $gte: qty } }, { allowSellingWhenOutOfStock: true }] },
  { $inc: { inStock: -qty } }, { session });          // matchedCount 0 => abort, 409

// Pay vs expire: the first writer wins, the second sees matchedCount 0.
orders.updateOne(
  { _id, paymentStatus: { $in: ['pending', 'failed'] }, expiresAt: { $gt: now } },
  { $set: { paymentStatus: 'paid' }, $inc: { version: 1 } }, { session });
```

**Alternatives.** Pessimistic locks (poor scaling, deadlocks); application-level mutex (breaks with multiple instances); read, check, write (race conditions).

**Consequences.** Correct under parallel requests and multiple instances. Transactions are short (no external calls inside). A helper retries `TransientTransactionError` and `UnknownTransactionCommitResult`.

---

## ADR-04. Transactional Outbox for email (and future events)

**Context.** Email must not delay or break payment, and must not be lost if the provider or the process fails. Writing to the DB and sending to a broker are two systems; doing both directly can lose or duplicate messages.

**Decision.** In the same transaction as the business change, insert an event into `outbox_events`. A separate worker picks events up and performs side effects.

Worker rules:
- **Claim with a lease** using atomic `findOneAndUpdate` (`status: pending` and `nextAttemptAt <= now` becomes `processing` with `lockedUntil = now + lease`). Parallel workers never take the same event.
- **Crash recovery:** an expired lease makes the event claimable again.
- **Retry with exponential backoff and jitter** (about 30 s, 2 min, 10 min, 1 h, ...), capped at `OUTBOX_MAX_ATTEMPTS`; after that status is `dead` (dead-letter), logged, and visible for manual replay.
- **Idempotency:** unique `dedupeKey` (for example `order-paid:<orderId>`) prevents duplicate events; the email record is also keyed, so a retry after a "sent but not acknowledged" crash does not send a second email (at-least-once delivery with effectively-once outcome).
- The queue is hidden behind a small `OutboxQueue` / `JobQueue` interface.

**Alternatives.** Redis + BullMQ (extra infrastructure to install locally; still needs outbox for atomicity); calling email inline with try/catch (violates requirements); in-memory queue (lost on restart).

**Consequences.** No extra infrastructure locally, and it survives restarts. Polling adds up to about one second of latency, which is fine for email. In production the consumer side can be swapped for SQS or RabbitMQ without touching business code (see architecture document).

---

## ADR-05. Expiry through a scheduled job plus read-time correction

**Context.** Unpaid orders must become `expired` after 10 minutes, independent of any client.

**Decision.**
- A scheduler runs every `EXPIRY_SCAN_INTERVAL_SECONDS` (default 30). It queries the compound index `{paymentStatus: 1, expiresAt: 1}` (status in `pending`, `failed`; `expiresAt <= now`), in batches of 100, and expires each order in its own transaction using a conditional update (see ADR-03).
- The job is **idempotent and safe on many instances**: a second instance simply gets `matchedCount 0`. For very large fleets a lease/leader lock (`locks` collection with TTL) can reduce wasted scans.
- **Read-time correction:** the API reports `expired` for any unpaid order whose `expiresAt` has passed. Payment attempts after the deadline are rejected regardless of the scheduler's lag.
- Time is accessed via an injectable `Clock` so tests can move time forward without waiting.

**Alternatives.** Per-order `setTimeout` (lost on restart, not multi-instance); MongoDB TTL index (deletes documents, cannot run business logic like returning stock); delayed messages in a broker (good in production, more infrastructure locally).

**Consequences.** Worst-case lag between deadline and written status is one scan interval; the user never observes it thanks to read-time correction.

---

## ADR-06. Order state machine in one place

**Decision.** All transitions live in `order.state-machine.ts`; services call it and never set statuses ad hoc.

```mermaid
stateDiagram-v2
    [*] --> pending: create order
    pending --> paid: payment success
    pending --> failed: payment failed
    failed --> paid: retry success
    failed --> failed: retry failed
    pending --> expired: 10 min elapsed
    failed --> expired: 10 min elapsed
    paid --> refunded: full refund
    expired --> [*]
    refunded --> [*]
```

`paymentStatus` is the source of truth. A separate `orderStatus` (`created`, `confirmed`, `cancelled`, `refunded`) is stored for future fulfilment features. Every transition appends to `statusHistory` (`from`, `to`, `at`, `reason`).

**Consequences.** Illegal transitions are impossible by construction and are covered by exhaustive unit tests.

---

## ADR-07. Money, tax and discount calculation

**Decision.**
- All money is an **integer in minor units**. No floating-point arithmetic anywhere in the pricing path.
- Calculation is a **pure function** `calculatePricing(items, coupon, vatRate)` with no I/O, covered by unit tests.
- Order of operations: `lineNet = unitPrice * qty` then `lineDiscount` (half-up, only for eligible lines) then `taxable = sum(lineNet - lineDiscount)` then `vat = roundHalfUp(taxable * rate)` then `total = taxable + vat`.
- VAT rates are config/data (`tax.ts` reads `VAT_GB` and `VAT_IE`), not scattered literals.
- The server is the only authority on prices. The client never sends prices or totals.

**Consequences.** Totals are deterministic, reproducible, and auditable from the stored snapshot.

---

## ADR-08. Idempotency for mutating requests

**Decision.** `POST /orders`, `/pay` and `/refund` accept `Idempotency-Key`. The key and a request fingerprint are stored with the result (unique index per customer and key); a replay returns the stored response, a different payload with the same key returns `422`. State-machine guards make `pay` and `refund` safe even without a key.

**Consequences.** Double clicks, network retries and mobile reconnects cannot create duplicate orders or double refunds.

**Scope refinement (implemented).** `Idempotency-Key` is supported on `POST /orders`, where a repeat would create a second resource. `pay` and `refund` do not need a key: they are idempotent by construction through the state machine and conditional updates. A repeated successful payment returns the existing result (`200`, header `idempotent-replayed: true`); a repeated refund returns `409 ALREADY_REFUNDED`.

---

## ADR-09. Data model and indexes

Collections: `customers`, `products`, `orders`, `payments` (attempts and refunds), `outbox_events`, `emails` (simulated mailbox), `idempotency_keys` (or embedded in orders for create).

```
customers:        { email: 1 } unique
products:         { category: 1 }
orders:           { customerId: 1, createdAt: -1, _id: -1 }   // customer list, cursor pagination
                  { orderNumber: 1 } unique
                  { customerId: 1, idempotencyKey: 1 } unique, partial (key exists)
                  { paymentStatus: 1, expiresAt: 1 }                           // scheduler scan
payments:         { orderId: 1, createdAt: -1 }
outbox_events:    { status: 1, nextAttemptAt: 1 }              // claim query
                  { dedupeKey: 1 } unique
                  { processedAt: 1 } TTL 30 days, partial: status = processed
emails:           { orderId: 1 }, { dedupeKey: 1 } unique
```

Notes:
- Items, price snapshot, discount and tax are **embedded** in the order (always read together, bounded size).
- `payments` is separate because it is append-only and unbounded in principle.
- Indexes are created by an idempotent `ensureIndexes` script at startup and in `npm run db:indexes`.
- The expiry index is a plain compound index rather than a partial one: partial filters with `$in` need MongoDB 6.0+, and a compound index works on any version at a small size cost. A partial variant is a possible optimisation once the minimum server version is fixed.
- Optimistic concurrency: `version` field incremented on every order change.

---

## ADR-10. Scaling and sharding plan (designed, not deployed)

| Collection | Plan |
|---|---|
| `orders` | Shard key `{ customerId: "hashed" }`. The dominant access pattern is "orders of one customer", so queries are targeted to a single shard; hashed spreads write load. A monotonically increasing key such as `_id` or `createdAt` would create a hot shard. Order lookup by `_id` alone becomes scatter-gather, so the API always carries `customerId` (we already require the email). |
| `payments`, `emails` | Same shard key via `customerId` if needed. |
| `products` | Not sharded: small and read-heavy. Add read replicas or a cache. |
| `customers` | Not sharded, `email` unique. |
| `outbox_events` | Not sharded; processed events expire via TTL. If throughput demands it, move consumption to a broker. |

Hot-SKU stock contention (one product document hit by many writers) is the first bottleneck. Mitigations in order of effort: reservation in batches, split counters (stock buckets), or a dedicated inventory service. Documented as a known limitation.

---

## ADR-11. Technology choices

| Area | Choice | Reason |
|---|---|---|
| Language | TypeScript (strict) everywhere | Required; shared types between API and web |
| API | Fastify + zod | Fast, schema-first validation, easy `inject()` for tests, OpenAPI generation |
| DB driver | Official `mongodb` driver | Direct control of transactions and atomic operators; no ORM hiding semantics |
| Logging | pino, with request and order ids | Structured, cheap |
| Frontend | React + Vite + React Router + TanStack Query | Simple, fast dev loop, cache and refetch handled |
| Unit and integration tests | Vitest + `mongodb-memory-server` (replica set) | One runner, no manual DB setup for tests |
| Browser E2E | Cypress (considered, not included) | It would live in the repo and run with one command and no account; no suite was written, see docs/qa/test-cases.md |
| Manual API testing | Swagger UI (`/docs`) + `.http` files | No extra tool to install |
| Local dev runner | `tsx` | No build step during development |

---

## ADR-12. Reliability checklist

- Graceful shutdown (stop taking work, finish current job, close connections).
- `/health` (liveness) and `/ready` (DB reachable).
- Unified error format `{ code, message, details }` with stable codes; `400/404/409/422` used consistently.
- Request validation at the boundary; never trust client-sent amounts.
- Rate limiting and security headers (`helmet`, CORS allow-list).
- Config validated at startup; the process fails fast on invalid env.
- No secrets in the repository; `.env.example` only.

---

## ADR-13. Repository layout: shared server code in `packages/core`

**Context.** `api` and `worker` both talk to MongoDB and both run domain operations (for example the scheduler expires orders using the same state machine and stock-return logic the API uses for refunds). A worker importing code from the API app would invert the dependency direction.

**Decision.** npm workspaces with three libraries and three apps:

| Workspace | Contents | Used by |
|---|---|---|
| `packages/shared` | Enums, money helpers, zod request/response schemas. No Node-only code | api, worker, web |
| `packages/core` | Config validation, Mongo client, indexes, transaction helper, document types, seed, logger, clock, `AppError`, and (from the next stages) order domain operations | api, worker |
| `apps/api`, `apps/worker`, `apps/web` | Delivery layers: HTTP, background jobs, UI | - |

This is a small refinement of the originally sketched tree (the `db/`, `config/` and `errors` folders moved from `apps/api` to `packages/core`).

**Other foundation choices.**
- TypeScript `moduleResolution: Bundler` with `tsx` for local execution and Vitest for tests: no `.js` suffixes in imports and no build step during development. A production image would bundle or compile (for example with `tsup`); listed in production readiness.
- Dependencies (`config`, `database`, `clock`, `logger`) are passed explicitly into `buildApp`, never imported as globals. This is what makes the in-memory replica set and `FakeClock` tests possible.
- Rates are carried as **basis points** (`VAT_GB_PERCENT=20` becomes `2000`) so tax maths stays in integers.

---

## ADR-14. One shared conditional transition for every status change

**Context.** Payment, refund and expiry change the same field from different processes (API and scheduler). Each needs the same guarantees: only legal source statuses, an exact audit entry, and a single winner under races.

**Decision.** `applyOrderTransition` in `packages/core` is the only code that changes `paymentStatus`. It is one `findOneAndUpdate` whose filter is built from the state machine (`sourceStatusesFor(event)`), optionally with a deadline condition (`before` for payments, `reached` for expiry, none for refunds), and whose update is an aggregation pipeline:

- the target status comes from `targetStatusFor(event)`, so the table is the single source of truth;
- the audit entry's `from` is `'$paymentStatus'`, evaluated by MongoDB against the document being replaced, so history can never record a stale status read earlier by the application;
- `version` is incremented in the same step.

It returns the updated document or `null`. On `null`, the caller re-reads the order and explains the failure with the state machine's precise error (`ORDER_EXPIRED`, `ALREADY_REFUNDED`, `INVALID_STATE_TRANSITION`).

**Side effects ride in the same transaction, and only the winner reaches them.** Payment writes the ledger row, `completedOrdersCount` and the outbox event after a successful transition; refund returns stock the same way. A loser sees `null` and never executes them, which is why stock is returned exactly once under 8 parallel refunds and why a paid order never has an expiry side effect.

**Tests.** The pay-vs-expire race runs 48 rounds with the two transactions deliberately overlapping (staggered start of 0 to 14 ms; both outcomes occur) and checks that side effects match the winner every time. The suite was validated by mutation: removing the status guard, hard-coding the audit `from`, skipping the outbox write and returning stock before the winner check each make tests fail.

**Consequences.** The worker's expiry job (next stages) reuses the same function, so API and scheduler cannot disagree about what a legal transition is.

---

## ADR-15. Outbox consumer and expiry job: delivery guarantees in detail

**Context.** ADR-04 and ADR-05 fix the approach (outbox, lease, scheduler). This record fixes the exact semantics, because "no lost events, no duplicate emails, no stuck orders" depends on them.

**Outbox queue** (`apps/worker/src/queue`)

| Concern | Decision |
|---|---|
| Claiming | One atomic `findOneAndUpdate`: `pending` and due, **or** `processing` with an expired lease, becomes `processing` with a new lease. Two workers cannot claim the same event |
| Worker crash | The lease expires and the event is claimed again. Nothing needs to detect the crash |
| Zombie workers | `attempts` is incremented by every claim and used as a **fencing token**: completing or failing an event requires `{status: processing, attempts: <the value I claimed>}`. A worker that was too slow matches nothing and cannot overwrite the result of the worker that took over |
| Poison events | An event that kills its worker is reclaimed after every lease expiry and its attempts keep growing. When `attempts > max`, it is dead-lettered without running the handler again |
| Retry | Exponential backoff (x4: 30 s, 2 min, 8 min, 32 min, capped at 1 h) with **equal jitter** (uniform in [exp/2, exp]): the floor gives the provider time to recover, the spread prevents a thundering herd after an outage |
| Permanent errors | `PermanentError` (unknown event type, missing order) goes straight to `dead`: retrying cannot help |
| Dead letters | Status `dead` with `deadAt` and `lastError`, kept for inspection. `replayDead` puts one back with a fresh attempt budget |
| Duplicates | Delivery is at-least-once. The notification's `dedupeKey` is unique in the `emails` collection, so a retry after "sent but the acknowledgement was lost" is suppressed: the customer receives exactly one email |
| Isolation | The API never calls the worker or the mail provider. A dead provider cannot slow or fail a payment |

**Expiry job** (`packages/core/src/orders/order.expiry.ts`, run by `apps/worker`)

- One transaction **per order**, gated by `applyOrderTransition` (ADR-14). Stock, coupon, counter and outbox event happen only for the winner, so re-running or running on several instances changes nothing.
- A run is bounded (`maxBatches` x `EXPIRY_BATCH_SIZE`); a backlog is finished by the next tick instead of monopolising the worker.
- One failing order is logged, excluded for the rest of the run (no endless re-scan) and retried on the next tick; it never blocks the others.
- Only the coupon this order redeemed is released (matched by `redeemedByOrderId`), so unrelated expired coupons are never revived.

**Scheduler** (`createPeriodicJob`): the next run is scheduled only after the previous one finished (no overlap), a failing run is logged without killing the loop, and `stop()` waits for the run in flight (graceful shutdown).

**How this is tested.** Deterministic: tests call `consumer.drain()` and `expireOrders()` directly with an injected `FakeClock`, so backoff delays, lease expiry and deadlines are asserted to the millisecond. One end-to-end test runs the real timers. Concurrency tests use two workers/instances against the same database and a full-stack pay-vs-scheduler race with different clocks. The suite was checked by mutation: removing the fencing token, lease reclaim, dead-lettering, dedupe, backoff growth, the poison check, stock/coupon/counter handling on expiry, the failure exclusion and the status guard each make tests fail.

**Consequences.** In production the consumer side can be moved to SQS/RabbitMQ behind the same `OutboxQueue` contract; fencing, dedupe and dead-lettering map onto visibility timeouts, idempotent consumers and DLQs.

---

## ADR-16. Frontend: server is the authority, the UI waits for background work

**Stack.** React 19, Vite, React Router, TanStack Query. No UI framework: the brief says visual design is not a priority, and semantic HTML plus about 150 lines of responsive CSS (tables turn into stacked cards under 640 px, dark mode via `prefers-color-scheme`) keep the bundle small (about 130 KB gzipped).

**Decisions**

| Concern | Decision | Why |
|---|---|---|
| Server state vs UI state | TanStack Query for everything that comes from the API; plain React context only for identity (email in `localStorage`) and the cart (reducer, persisted) | Caching, refetching and invalidation are not reinvented; the cart reducer is a pure function with its own unit tests |
| Prices and totals | Never computed as authoritative on the client. Checkout calls `POST /orders/quote`; the cart page shows only a labelled estimate | One calculation, in one place (ADR-07); a client-side copy would drift |
| Time | The countdown is a display only. When it reaches zero (or when the order page polls), the server is asked; availability of "Pay" and "Refund" comes from the server's `availableActions` | The server owns the 10-minute rule and clock (A24); client clocks can be wrong |
| Background results | Screens that wait for background work poll: the order page while it can still be paid (status may flip to `expired` by itself), the mailbox until the expected emails arrive (bounded). A rejected payment triggers an immediate refresh | The customer sees the truth without reloading; polling is bounded so a dead mail provider cannot create endless traffic |
| Double submit | Two layers: the button is disabled while the request runs, and an `Idempotency-Key` that is stable for identical checkout content and changes when the content changes | A retry of the same request can never create a second order, and a changed cart never causes a "key reused" error |
| Errors | Stable error codes are mapped to customer-readable messages in one file; raw server text and 5xx details are never shown | Consistent, testable, no leakage |
| Accessibility | Labels on every input, `role="alert"` for errors, `role="timer"`, status never by colour alone, explicit accessible names on icon-less action buttons | Usability across devices and assistive technology |

**Testing.** The UI is tested end to end in jsdom against the REAL API (Fastify on a random port) and a REAL MongoDB replica set, with a controllable clock and the real worker functions: sign-in, catalogue by currency, cart limits, coupon preview, placing an order, retry after a failed payment, asynchronous email, refund with confirmation, expiry appearing by itself, a stale page paying after the deadline, double click, "someone took the last unit", pagination. Mutation checks confirmed the tests fail when polling, `availableActions` gating, refresh-after-error, the double-submit layers or message mapping are broken.

**Not covered by these tests (honest limits).** Real layout and CSS (jsdom does not render), real browser behaviour (focus, native validation). A real-browser end-to-end run (for example with Cypress) is not included.

