# Architecture

This document describes the **proposed production architecture**, how it maps to the **local implementation**, and the main runtime flows. Rationale for individual choices is in [decisions.md](decisions.md).

## 1. Production architecture (target)

```mermaid
flowchart LR
    U["Customer browser"] --> CDN["CDN / static hosting<br/>React SPA"]
    U --> LB["Load balancer / API gateway<br/>TLS, rate limiting"]
    LB --> API1["API instance 1"]
    LB --> API2["API instance N<br/>stateless"]

    API1 --> DB[("MongoDB replica set<br/>later: sharded cluster")]
    API2 --> DB

    SCH["Scheduler<br/>expire unpaid orders<br/>leader lock"] --> DB
    DB -. "outbox events" .-> REL["Outbox relay"]
    REL --> MQ[["Message broker<br/>SQS / RabbitMQ<br/>+ dead-letter queue"]]
    MQ --> W1["Worker 1"]
    MQ --> W2["Worker N<br/>email handlers"]
    W1 --> MAIL["Email provider<br/>SES / SendGrid"]
    W2 --> MAIL
    W1 --> DB
    W2 --> DB

    API1 -.-> OBS["Logs, metrics, traces, alerts"]
    SCH -.-> OBS
    W1 -.-> OBS
```

### Components and responsibilities

| Component                   | Responsibility                                                                                                                       | Scaling                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| **React SPA (CDN)**         | Browsing products, checkout, order list and actions                                                                                  | Static, CDN cached            |
| **Load balancer / gateway** | TLS, routing, coarse rate limiting, health checks                                                                                    | Managed                       |
| **API** (stateless)         | Validation, pricing, order creation, payment simulation, refunds, queries; writes business data and outbox events in one transaction | Horizontal, by request rate   |
| **MongoDB**                 | System of record. Replica set for HA and transactions; sharded by `customerId` (hashed) for `orders` when volume requires            | Vertical first, then sharding |
| **Scheduler**               | Expires unpaid orders every 30 s; idempotent; leader lock avoids redundant scans                                                     | 1 active, N standby           |
| **Outbox relay**            | Moves committed outbox events to the broker (production). Locally the worker reads the outbox directly                               | Small, horizontal             |
| **Message broker + DLQ**    | Buffers side-effect work, absorbs spikes, isolates failures, holds poison messages                                                   | Managed                       |
| **Worker**                  | Consumes events, renders and sends emails, retries with backoff                                                                      | Horizontal, by queue depth    |
| **Email provider**          | Actual delivery                                                                                                                      | External                      |
| **Observability**           | Structured logs with `requestId` and `orderId`, metrics (queue depth, dead events, expiry lag), tracing, alerts                      | Platform                      |

## 2. Local implementation

```mermaid
flowchart LR
    WEB["apps/web<br/>Vite + React"] -->|HTTP| API["apps/api<br/>Fastify"]
    API -->|"transactions"| MONGO[("MongoDB<br/>single-node replica set")]
    subgraph WORKER["apps/worker (one process locally, two modules)"]
        SCH["scheduler<br/>expireOrders.job"]
        CONS["outbox consumer<br/>lease + retry + DLQ"]
        MAIL["FakeEmailProvider<br/>writes to emails collection and console"]
        CONS --> MAIL
    end
    SCH --> MONGO
    CONS --> MONGO
    MAIL --> MONGO
```

### Implemented, simulated, still needed

| Area                                                                        | Local                                         | Status                                                                                                      |
| --------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| API, validation, pricing, VAT, coupons                                      | `apps/api`                                    | **Implemented**                                                                                             |
| Transactions, atomic stock, state machine, idempotency                      | MongoDB replica set                           | **Implemented**                                                                                             |
| Indexes (including partial and TTL)                                         | `ensureIndexes`                               | **Implemented**                                                                                             |
| Scheduler for expiry                                                        | `apps/worker/scheduler`                       | **Implemented** (single instance tested; multi-instance safety by design and covered by a concurrency test) |
| Outbox queue with lease, backoff, DLQ                                       | MongoDB collection                            | **Implemented** (acts as the queue)                                                                         |
| Frontend                                                                    | `apps/web`                                    | **Implemented**                                                                                             |
| Message broker                                                              | Outbox collection polled by worker            | **Simulated** (behind a `JobQueue` interface)                                                               |
| Email provider                                                              | `FakeEmailProvider`, optional random failures | **Simulated**                                                                                               |
| Payment provider                                                            | Buttons "pay successfully / fail"             | **Simulated**                                                                                               |
| Sharding                                                                    | Described, not deployed                       | **Designed only**                                                                                           |
| Auth, secrets manager, CI/CD, IaC, monitoring stack, backups, load balancer | None                                          | **Needed before production** (see [production-readiness.md](production-readiness.md))                       |

## 3. Key flows

### 3.1 Create order

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant D as MongoDB
    C->>A: POST /orders (email, items, coupon, Idempotency-Key)
    A->>D: find customer by email
    alt customer missing
        A-->>C: 404 CUSTOMER_NOT_FOUND
    end
    A->>D: load products, check prices in customer currency
    A->>A: validate coupon, calculatePricing (pure)
    A->>D: BEGIN TRANSACTION
    A->>D: reserve stock (conditional $inc per product)
    A->>D: redeem coupon (conditional update)
    A->>D: insert order (pending, expiresAt = now + 10 min)
    D-->>A: COMMIT
    A-->>C: 201 order with items, discount, VAT, total
```

If any step fails (for example stock `matchedCount = 0`), the transaction aborts and nothing is changed.

### 3.2 Payment, outbox and email (email never blocks payment)

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant D as MongoDB
    participant W as Worker
    participant E as Email provider
    C->>A: POST /orders/:id/pay (success)
    A->>D: BEGIN
    A->>D: conditional update pending/failed to paid (and not expired)
    A->>D: insert payment, completedOrdersCount +1
    A->>D: insert outbox event OrderPaid (dedupeKey)
    D-->>A: COMMIT
    A-->>C: 200 paid
    Note over A,C: Payment is complete here. Email is not involved yet.
    loop poll
        W->>D: claim event with lease (atomic)
        W->>E: send confirmation email
        alt success
            W->>D: mark processed
        else failure
            W->>D: attempts +1, nextAttemptAt = backoff, back to pending
            Note over W,D: after max attempts: status dead (DLQ)
        end
    end
```

Worker crash while `processing`: the lease expires and another worker claims the event again. The email record uses the same dedupe key, so a repeated attempt cannot create a second email.

### 3.3 Expiry (independent of any client)

```mermaid
sequenceDiagram
    participant S as Scheduler (every 30 s)
    participant D as MongoDB
    S->>D: find pending/failed orders with expiresAt <= now (partial index, batch 100)
    loop each order
        S->>D: BEGIN
        S->>D: conditional update to expired (only if still pending/failed)
        S->>D: return stock, release coupon, abandonedOrdersCount +1
        S->>D: insert outbox OrderExpired
        D-->>S: COMMIT
    end
    Note over S,D: If the customer paid a moment earlier, the conditional update matches 0 documents and the order stays paid.
```

### 3.4 Refund

`POST /orders/:id/refund` runs one transaction: conditional update `paid` to `refunded`, insert refund record, return stock, insert `OrderRefunded` outbox event. A second request matches 0 documents and returns `409 ALREADY_REFUNDED`.

## 4. Concurrency and failure handling summary

| Risk                                    | Protection                                                                  |
| --------------------------------------- | --------------------------------------------------------------------------- |
| Two customers buy the last item         | Conditional atomic stock update; one wins, the other gets `409`             |
| Pay and expire at the same moment       | Conditional status update; exactly one succeeds                             |
| Double click or client retry            | `Idempotency-Key` plus state-machine guards                                 |
| Same coupon used in two parallel orders | Conditional coupon update guarded by `expired = false`                      |
| API instance dies mid-request           | Transaction is not committed, so no partial state                           |
| Worker dies mid-email                   | Lease expires, event is reclaimed; dedupe key prevents a duplicate email    |
| Email provider down                     | Retries with backoff, then dead-letter; payment and order status unaffected |
| Several scheduler instances             | Idempotent conditional updates (optional leader lock)                       |
| Application restart                     | All state is in MongoDB; nothing is kept in memory                          |

## 5. Local runtime view

```
Process        Command                 Port    Depends on
api            npm run dev:api         3000    MongoDB
worker         npm run dev:worker      none    MongoDB
web            npm run dev:web         5173    api
mongod         docker compose up -d    27017   replica set rs0
```
