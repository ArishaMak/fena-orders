# Fena Orders

Orders module for an e-commerce project: order creation with coupons and VAT, simulated payments, automatic expiry of unpaid orders, confirmation emails with reliable delivery, full refunds, and a React storefront. Built as the Fena full-stack engineering assessment ([original brief](docs/assignment.md)).

**Stack:** Node.js 20+/TypeScript, Fastify, MongoDB (replica set, transactions), React + Vite + TanStack Query, Vitest, mongodb-memory-server.

## Screenshots

> Captured with the seed data from `npm run db:seed`. Files live in [`docs/screenshots/`](docs/screenshots).

|                                                                                                                                                                                                                                                                                                                                             |                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![Sign in](docs/screenshots/image1.png)<br>**Sign in.** No password (authentication is out of scope): the customer is identified by email; demo customers are one click away.                                                                                                                                                               | ![Products](docs/screenshots/image2.png)<br>**Catalogue.** Prices in the customer's currency, excluding VAT; sold-out and backorder products are visible; a product with no price in the customer's currency cannot be added.                                                                                                                      |
| ![Checkout](docs/screenshots/image3.png)<br>**Checkout.** The server previews items, discount, VAT and total payable (`POST /orders/quote`) before anything is reserved; coupon applied here.                                                                                                                                               | ![Awaiting payment](docs/screenshots/image4.png)<br>**Order, awaiting payment.** Countdown to the payment deadline (10 minutes by default; a short window was used for this capture), the two simulated payment buttons, the full price breakdown (items, VAT 23 % for an Irish customer, total payable), an empty mailbox and the status history. |
| ![Paid](docs/screenshots/image5.1.png)<br>**Order, paid.** The confirmation email is now in the simulated mailbox, with items, VAT and the amount paid. It is sent by the background worker after the payment, not by the payment request. The payment buttons are gone and a refund button is offered; the history shows both transitions. | ![My orders](docs/screenshots/image5.2.png)<br>**My orders.** The customer's orders with date, status and total; the order just paid shows as _Paid_.                                                                                                                                                                                              |
| ![Expired](docs/screenshots/image6.png)<br>**Order, expired.** Not paid in time: the page changed to "Expired" on its own, stock and coupon were released, and no actions are offered.                                                                                                                                                      |                                                                                                                                                                                                                                                                                                                                                    |

## What is in the box

| Part   | Where             | Role                                                                                                                                |
| ------ | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| API    | `apps/api`        | HTTP, validation, pricing, orders, payments, refunds                                                                                |
| Worker | `apps/worker`     | Outbox consumer (emails, retries, dead-letter) and the scheduler that expires unpaid orders. Runs independently of any HTTP request |
| Web    | `apps/web`        | Storefront: sign-in by email, catalogue, cart, checkout, orders, order details                                                      |
| Core   | `packages/core`   | Config, MongoDB access, indexes, transactions, domain rules (pricing, coupons, state machine, expiry) shared by API and worker      |
| Shared | `packages/shared` | Enums, money helpers, request schemas and DTOs shared by API and web                                                                |

Architecture diagrams and the production design: [docs/architecture.md](docs/architecture.md). Decisions: [docs/decisions.md](docs/decisions.md). Assumptions: [docs/assumptions.md](docs/assumptions.md).

## Quick start

Prerequisites: **Node.js 20 or 22**, and **either Docker or a local MongoDB** that can run as a replica set (transactions need one).

```bash
git clone https://github.com/ArishaMak/fena-orders.git && cd fena-orders

# 1. MongoDB as a single-node replica set (pick one)
docker compose up -d
#    or, with a local mongod:
#    mongod --replSet rs0 --dbpath ./.data/db --port 27017
#    mongosh --eval "rs.initiate()"        # once

# 2. install, create .env, create indexes, load seed data
npm run setup

# 3. run API + worker + web together
npm run dev
```

### Open the app

When `npm run dev` prints `Local: http://localhost:5173/`, open **http://localhost:5173** in a browser.

```bash
open http://localhost:5173          # macOS
# xdg-open http://localhost:5173    # Linux
# start http://localhost:5173       # Windows
```

| Process                   | Port     | Address                                                |
| ------------------------- | -------- | ------------------------------------------------------ |
| **Web (the app you use)** | **5173** | **http://localhost:5173**                              |
| API                       | 3000     | http://localhost:3000 (`/health`, `/ready`)            |
| MongoDB                   | 27017    | `mongodb://localhost:27017/fena_orders?replicaSet=rs0` |

In development the web app calls the API through the Vite proxy: requests to `http://localhost:5173/api/...` are forwarded to `http://localhost:3000/...` (the `/api` prefix is removed). To call the API directly use port 3000 without the prefix, for example `http://localhost:3000/products`.

You can also run the three processes separately: `npm run dev:api`, `npm run dev:worker`, `npm run dev:web`.

### Demo customers (seed data)

| Email               | Delivery     | Prices | Notes                                                                        |
| ------------------- | ------------ | ------ | ---------------------------------------------------------------------------- |
| alice@example.com   | GB (VAT 20%) | GBP    | coupons `WELCOME10` (all products), `FURN20` (furniture); `OLD50` is expired |
| brian@example.ie    | IE (VAT 23%) | EUR    | coupons `ELEC15` (electronics), `SAVE5`                                      |
| charlie@example.com | GB           | EUR    | country and currency differ: GB VAT on EUR prices                            |
| dana@example.com    | GB           | GBP    | `WELCOME10`                                                                  |

Special products: _Limited Edition Chair_ (one unit), _Vintage Lamp_ (sold out), _Game Console_ (backorder allowed), _UK Plug Adapter_ (no EUR price).

### Trying each requirement

| Requirement                    | How to see it                                                                                                                                                                                                                                                                                                    |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Order with coupon, VAT, total  | Add products, open checkout, apply a coupon; the total comes from the server (`POST /orders/quote`)                                                                                                                                                                                                              |
| Unknown customer rejected      | Sign in with an unknown email; or `POST /orders` with one (404)                                                                                                                                                                                                                                                  |
| Payment success / failure      | On the order page use the two simulated payment buttons; a failed attempt can be retried                                                                                                                                                                                                                         |
| **Expiry after 10 minutes**    | Set `ORDER_EXPIRY_MINUTES=1` and `EXPIRY_SCAN_INTERVAL_SECONDS=5` in `.env`, restart, place an order and wait without touching anything; close the browser tab if you like, the worker still expires it and releases stock and coupon                                                                            |
| **Email retries without loss** | Set `EMAIL_FAILURE_RATE=0.7` and `OUTBOX_BACKOFF_BASE_SECONDS=2`, restart the worker, pay an order: the worker log shows failed attempts with growing delays (roughly 30 s, 2 min, 8 min by default, each randomised between half and full value); the mailbox section of the order page shows exactly one email |
| Email never blocks payment     | Stop the worker, pay an order: payment completes immediately; start the worker and the email arrives                                                                                                                                                                                                             |
| Full refund                    | Pay an order, then "Request full refund"; stock is returned and a refund email is sent                                                                                                                                                                                                                           |

Plain HTTP examples for every endpoint are in [`api-requests/`](api-requests) (VS Code REST Client).

## Project structure: what each file is for

```
fena-orders/
├─ apps/                 runnable programs
│  ├─ api/               HTTP server
│  ├─ worker/            background jobs
│  └─ web/               React storefront
├─ packages/             libraries shared by the apps
│  ├─ shared/            safe for the browser: enums, money maths, schemas, DTOs
│  └─ core/              server only: database, config, domain rules (used by api AND worker)
├─ tests/                unit, integration and UI tests
├─ docs/                 documentation
├─ api-requests/         ready-made HTTP requests (VS Code REST Client)
├─ docker-compose.yml    MongoDB as a single-node replica set
└─ .env.example          every setting with its default
```

**Why `packages/core` exists:** the API and the worker both talk to the database and both apply the same business rules (for example, the worker expires an order with the same state machine the API uses for refunds). Putting that code in a shared server-only package avoids the worker importing from the API app.

### `packages/shared/src`

| File               | Purpose                                                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `enums.ts`         | Allowed values: countries, currencies, categories, payment and order statuses, outbox event types                             |
| `money.ts`         | Integer money maths: rounding half up, applying a rate in basis points, display formatting. No floating point in calculations |
| `limits.ts`        | Business limits: at most 20 lines, quantity 1 to 99, maximum price                                                            |
| `order.schemas.ts` | Zod request schemas (strict: unknown fields rejected) and the response types shared with the web app                          |

### `packages/core/src`

| File                            | Purpose                                                                                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `config/env.ts`                 | Reads and validates environment variables at startup; fails fast with a readable message. Converts VAT percentages to basis points |
| `errors.ts`                     | `AppError` and the mapping of stable error codes to HTTP statuses                                                                  |
| `clock.ts`                      | `Clock` interface and `FakeClock`, so tests can move time forward instead of waiting 10 minutes                                    |
| `logger.ts`                     | Structured logging (pino)                                                                                                          |
| `db/types.ts`                   | Shape of every stored document (customer, product, order, payment, outbox event, email)                                            |
| `db/client.ts`                  | MongoDB connection and typed collections; refuses to start without a replica set and says how to fix it                            |
| `db/indexes.ts`                 | All indexes, created idempotently at startup                                                                                       |
| `db/transaction.ts`             | `withTransaction`: runs a transaction and retries on transient conflicts                                                           |
| `db/seed.ts`                    | Demo data: 4 customers and 9 products chosen to exercise every rule                                                                |
| `cli/seed.ts`, `cli/indexes.ts` | Commands behind `npm run db:seed` and `npm run db:indexes`                                                                         |
| `orders/tax.ts`                 | VAT rate for a delivery country                                                                                                    |
| `orders/coupon.rules.ts`        | Coupon eligibility: owner, not used, category match, valid discount                                                                |
| `orders/pricing.ts`             | Pure price calculation (lines, discount, VAT, total) and price lookup by currency                                                  |
| `orders/order.state-machine.ts` | The one table of allowed status transitions, precise errors, "effective" status after the deadline, available actions              |
| `orders/order.transitions.ts`   | The single conditional update that changes a payment status, shared by payment, refund and expiry                                  |
| `orders/order.release.ts`       | Returning stock and releasing a coupon                                                                                             |
| `orders/order.expiry.ts`        | Expiring one order, and a batch run over overdue orders                                                                            |
| `orders/outbox.ts`              | Building and writing outbox events                                                                                                 |

### `apps/api/src`

| File                                  | Purpose                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------ |
| `main.ts`                             | Starts the API: config, database, indexes, server, graceful shutdown                 |
| `app.ts`                              | Builds the Fastify app without opening a port (so tests can call it directly)        |
| `common/errors.ts`                    | One error format for every failure: `{code, message, details}`; internals never leak |
| `common/health.routes.ts`             | `/health` (process alive) and `/ready` (database reachable)                          |
| `common/idempotency.ts`               | `Idempotency-Key` parsing and request fingerprint                                    |
| `modules/products/*`                  | Read-only catalogue                                                                  |
| `modules/customers/*`                 | Customer lookup, coupon redemption, profile endpoint for the UI                      |
| `modules/orders/orders.routes.ts`     | HTTP routes for quote, create, list, details, pay, refund, mailbox                   |
| `modules/orders/orders.service.ts`    | Order creation: pricing, then one transaction (stock, coupon, order)                 |
| `modules/orders/payments.service.ts`  | Simulated payment attempts                                                           |
| `modules/orders/refunds.service.ts`   | Full refunds                                                                         |
| `modules/orders/orders.repository.ts` | Database queries for orders and cursor pagination                                    |
| `modules/orders/orders.dto.ts`        | Maps a stored order to the API response, including the effective status              |
| `modules/orders/order-number.ts`      | Readable order numbers (`FN-XXXXXXXX`)                                               |

### `apps/worker/src`

| File                            | Purpose                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------- |
| `main.ts`                       | Starts the worker and shuts it down gracefully                                                    |
| `worker.ts`                     | Wires the queue, the consumer and the expiry job together                                         |
| `queue/outbox.queue.ts`         | Queue on top of MongoDB: claim with a lease, retry with backoff, dead-letter, replay              |
| `queue/outbox.consumer.ts`      | Processing loop: claim an event, run its handler, record the result                               |
| `queue/backoff.ts`              | Retry delay: exponential with jitter                                                              |
| `handlers/*`                    | What to do per event type (payment email, refund email, nothing for expiry)                       |
| `email/email.port.ts`           | The contract a mail provider must satisfy                                                         |
| `email/email.fake.ts`           | Simulated provider: writes to the `emails` collection; can be made to fail to demonstrate retries |
| `email/templates.ts`            | Email texts                                                                                       |
| `scheduler/scheduler.ts`        | Runs a job periodically without overlapping runs; waits for the current run on shutdown           |
| `scheduler/expireOrders.job.ts` | One tick of the expiry job                                                                        |

### `apps/web/src`

| File                                   | Purpose                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `main.tsx`, `App.tsx`, `providers.tsx` | Entry point, routes, and the providers (data fetching, identity, cart)                                 |
| `api/client.ts`                        | Typed calls to the API and a single error class                                                        |
| `api/queries.ts`                       | Data hooks: loading, mutations, polling while waiting for background results                           |
| `api/errors.ts`                        | Turns error codes into messages for the customer                                                       |
| `state/cart.tsx`                       | The cart: a pure reducer with the business limits, saved in the browser                                |
| `state/identity.tsx`                   | Which customer is signed in (email)                                                                    |
| `hooks/*`                              | Countdown clock, idempotency key, identity re-export                                                   |
| `components/*`                         | Status badge, countdown, payment buttons, coupon input, price summary, quantity field, layout, sign-in |
| `pages/*`                              | Products, cart, checkout, orders list, order details                                                   |
| `styles.css`                           | Responsive layout, dark mode                                                                           |

### `tests/` and `docs/`

| Path                           | Purpose                                                                                      |
| ------------------------------ | -------------------------------------------------------------------------------------------- |
| `tests/unit/`                  | Fast tests of pure rules (pricing, coupons, VAT, state machine, backoff, templates)          |
| `tests/integration/`           | API and worker against a real MongoDB replica set (transactions, concurrency, queue, expiry) |
| `tests/web/`                   | The real React app against the real API and database                                         |
| `tests/e2e/`                   | Cypress specs: the real app in a real browser (run separately from `npm test`)               |
| `tests/helpers/`               | Shared setup: in-memory replica set, app and worker builders, polling helper                 |
| `docs/architecture.md`         | Diagrams and the production design                                                           |
| `docs/decisions.md`            | Decision records: problem, choice, alternatives, consequences                                |
| `docs/assumptions.md`          | Every business assumption, numbered                                                          |
| `docs/production-readiness.md` | What a real deployment still needs                                                           |
| `docs/qa/test-cases.md`        | Requirement-to-test traceability                                                             |
| `docs/qa/bug-reports.md`       | Defects and test-quality findings                                                            |
| `docs/ai-usage.md`             | How AI was used                                                                              |
| `docs/assignment.md`           | The original brief                                                                           |

## Tests

```bash
npm test                 # everything: unit, integration, UI
npm run test:unit
npm run test:integration
npm run typecheck && npm run lint
```

Integration and UI tests use a **real MongoDB replica set** started in memory by `mongodb-memory-server`; nothing needs to be installed, but the **first run downloads a MongoDB binary** (internet access needed once) and the full suite takes about two minutes. Current result: 21 test files, 304 tests.

### Browser end-to-end tests (Cypress)

`tests/e2e` contains five Cypress specs that drive the real application in a real browser. They are **not part of `npm test`**: start the stack first, then run Cypress in a second terminal.

```bash
npm run dev                  # terminal 1: API + worker + web
npx cypress run              # terminal 2: headless run   (or: npx cypress open)
```

| Spec                    | What it checks                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| `happy-path.cy.ts`      | Sign in, add an available product, check out, pay, receive the email, view the order        |
| `payment-retry.cy.ts`   | A failed payment attempt, then a successful retry                                           |
| `refund.cy.ts`          | Pay an order and complete a full refund after confirmation                                  |
| `order-expiry.cy.ts`    | An unpaid order becomes _Expired_ after the configured expiry window (takes about a minute) |
| `mobile-viewport.cy.ts` | At 390x844 the pages render cleanly and navigation works without horizontal overflow        |

The expiry spec needs a short deadline, so start the stack for it with `ORDER_EXPIRY_MINUTES=1 EXPIRY_SCAN_INTERVAL_SECONDS=5 npm run dev` (or put those values in `.env`). Result of the last full run: **5 specs, 5 tests, all passing, about 1 min 13 s**. Cypress warns that its bundled Electron browser is deprecated; if Chrome is installed, `npx cypress run --browser chrome` avoids the warning.

What is tested and why: [docs/qa/test-cases.md](docs/qa/test-cases.md). Defects and test-quality findings: [docs/qa/bug-reports.md](docs/qa/bug-reports.md).

## API summary

| Method and path                     | Purpose                                                            |
| ----------------------------------- | ------------------------------------------------------------------ |
| `GET /products[?currency=]`         | Catalogue                                                          |
| `GET /customers/profile?email=`     | Currency, country and usable coupons (stand-in for a session, A45) |
| `POST /orders/quote`                | Price preview, reserves nothing                                    |
| `POST /orders`                      | Create order. Optional `Idempotency-Key`                           |
| `GET /orders?email=&limit=&cursor=` | My orders, cursor pagination                                       |
| `GET /orders/:id?email=`            | Order details, effective status, available actions                 |
| `POST /orders/:id/pay`              | Simulated payment `{email, outcome: success\|fail}`                |
| `POST /orders/:id/refund`           | Full refund                                                        |
| `GET /orders/:id/emails?email=`     | Simulated mailbox of an order                                      |

Errors always look like `{ "code": "...", "message": "...", "details": ... }`.

## Configuration

All settings are environment variables, validated at startup (`.env.example` lists them with defaults). The business-relevant ones: `ORDER_EXPIRY_MINUTES` (10), `EXPIRY_SCAN_INTERVAL_SECONDS` (30), `VAT_GB_PERCENT` (20), `VAT_IE_PERCENT` (23), `EMAIL_FAILURE_RATE` (0), `OUTBOX_MAX_ATTEMPTS` (8), `OUTBOX_BACKOFF_BASE_SECONDS` (30).

## Main ideas, in one paragraph each

**Consistency.** Every state change that touches more than one document runs in a MongoDB transaction, and races are decided by conditional updates (compare-and-set), not by locks or read-then-write. Stock reservation, coupon redemption, payment vs expiry and refunds were verified under real concurrency.

**No lost or duplicated emails.** The API writes an outbox event in the same transaction as the payment. A separate worker claims events with a lease, retries with exponential backoff and jitter, dead-letters after the attempt limit, ignores late "zombie" workers (fencing token) and suppresses duplicate deliveries by key.

**Expiry.** A scheduler in the worker expires overdue orders in small independent transactions and returns stock and coupon. The API additionally reports an overdue order as expired immediately, so customers never see a stale status.

## Known limitations

- No authentication (out of scope): the customer is identified by email; this is a stand-in, not security.
- The queue is MongoDB polling, not a broker; fine for moderate load, replaced behind the `OutboxQueue` contract in production.
- One shared VAT rate per country, one coupon per order, refunds are full only (per the brief).
- A single very popular product is a write hotspot (one stock counter); see [production readiness](docs/production-readiness.md).
- No load tests. The Cypress browser tests are run manually and are not part of `npm test` (which tests the UI in jsdom against the real API and database, so layout and CSS are only covered by the Cypress runs).

## Further reading

[Architecture](docs/architecture.md) · [Decisions](docs/decisions.md) · [Assumptions](docs/assumptions.md) · [Production readiness](docs/production-readiness.md) · [AI-assisted development](docs/ai-usage.md) · [Test cases](docs/qa/test-cases.md) · [Bug reports](docs/qa/bug-reports.md)
