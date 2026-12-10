# Production Readiness

This document outlines what is already in place in `fena-orders` and what must be addressed before deploying the module to a production environment.

## Implemented in Current Solution

- **Atomic Transactional Mutations:** Order creation, stock/coupon reservations, and initial outbox event writes execute inside MongoDB multi-document transactions (`rs0`).
- **Idempotency & Lifecycle Guards:** Order placement, payment attempts, and refunds enforce idempotency and valid state transitions with audit status history.
- **Asynchronous Outbox & Order Expiration:** A dedicated worker processes outbox events with retry/backoff and expires unpaid orders past `expiresAt` while releasing stock and coupon capacity.
- **Automated Test Coverage:** Unit, integration, concurrency, and headless Chrome Cypress E2E suites verify core workflows and edge cases.

## Required Before Production

1. **Authentication & Authorization**
   - Replace email-based customer selection with real authentication (e.g., JWT/OIDC sessions) and enforce ownership/role checks on every order, profile, payment, refund, and email-log endpoint.
2. **Real Payment Gateway & Webhook Handling**
   - Replace simulated payment outcomes with a real payment provider integration, idempotency keys tied to provider event IDs, cryptographic webhook signature verification, and reconciliation for delayed or out-of-order events.
3. **Production Email Delivery**
   - Replace the simulated email log/sender with a real transactional email service (e.g., SES, Postmark, SendGrid) featuring templated rendering, delivery/bounce tracking, and dead-letter handling.
4. **Multi-Instance Worker Coordination**
   - When running multiple `@fena/worker` replicas, add distributed locking or atomic claim/lease semantics so workers scale horizontally without duplicate processing or lock contention.
5. **Observability, Metrics & Alerting**
   - Export structured logs to centralized log storage, instrument metrics (order creation/failure rates, payment/refund outcomes, outbox queue lag, expiry job duration/errors, HTTP latency), and configure actionable alerts.
6. **Security, Rate Limiting & Secrets Management**
   - Enforce TLS/HTTPS, strict CORS and security headers, per-IP/per-user rate limiting, strict input validation, and secret injection from a vault/secret manager instead of local `.env` files.
7. **High-Availability MongoDB & Backups**
   - Run a multi-node MongoDB replica set with automated backups, tested restore/point-in-time recovery procedures, managed index rollouts, and tuned connection pools.
