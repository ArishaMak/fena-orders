# Business Assumptions

The assignment intentionally leaves some rules open. This document lists every assumption made, why, and where it can be changed. Items marked **[config]** are driven by configuration, not code.

## 1. Identity and access

| # | Assumption | Rationale |
|---|---|---|
| A1 | There is no authentication. A customer is identified by the email entered in the UI (stored in `localStorage`). | Auth is explicitly out of scope. |
| A2 | Email matching is case-insensitive and trimmed. Emails are stored lowercase. | Avoids "customer not found" for `John@x.com` vs `john@x.com`. |
| A3 | Order read and action endpoints require the customer's email and check ownership. A wrong email returns `404`, not `403`. | Minimal protection without auth; does not reveal that an order exists. Known weakness, see limitations. |

## 2. Products and pricing

| # | Assumption | Rationale |
|---|---|---|
| A4 | The order currency is always `customer.orderCurrency`. | The customer model fixes the currency. |
| A5 | If a product has no price in the customer's currency (`gbpMinor` / `eurMinor` missing), it cannot be added to that customer's order (`422 PRICE_NOT_AVAILABLE`). | No FX conversion rules exist; inventing one would be wrong. |
| A6 | `deliveryCountry` and `orderCurrency` are independent. A GB customer with EUR currency is valid: VAT follows the country, price follows the currency. | The data model stores them separately. |
| A7 | VAT rates: **GB 20 %, IE 23 %** (standard rates). **[config]** (`VAT_GB_PERCENT`, `VAT_IE_PERCENT`; stored internally as basis points) | Assignment says "standard VAT rate" but gives no numbers. |
| A8 | Prices are VAT-exclusive (per the spec). VAT is added on top of the discounted net amount. | Spec statement. |
| A9 | Rounding: half-up to the nearest minor unit. Line discounts are rounded per line, VAT is computed once on the order's taxable total. | One VAT rounding step per order keeps totals consistent and simple to reproduce on an invoice. |
| A10 | The product's price, name, VAT rate and discount percentage are **snapshotted** into the order at creation. Later product changes do not affect existing orders. | Standard e-commerce and audit requirement. |

## 3. Discount coupons

| # | Assumption | Rationale |
|---|---|---|
| A11 | A coupon is eligible only if it belongs to the ordering customer and `expired = false`. | Coupons live in the customer record. |
| A12 | One coupon per order. | Spec says "an eligible discount coupon". |
| A13 | `category = null` discounts all items. A category coupon discounts only items of that category. If no item matches, the coupon is rejected (`422 COUPON_NOT_APPLICABLE`). | Avoids silently "using up" a coupon that gives no benefit. |
| A14 | A coupon is **single-use**. Creating an order marks it `expired = true` atomically (guarded by `expired = false`), so two parallel orders cannot use it twice. | The model has only an `expired` flag and no usage counter. |
| A15 | If the order **expires unpaid**, the coupon is released (`expired = false`). A **refund does not** restore the coupon. | An abandoned order should not burn the coupon. A paid-then-refunded order has used the benefit. Easy to change if the business disagrees. |
| A16 | The discount is a percentage of the net price (before VAT). | Prices are stored ex-VAT. |
| A41 | Coupon codes are matched case-insensitively and trimmed (`welcome10` = `WELCOME10`). | Friendlier input; codes in seed data are unique per customer ignoring case. |

## 4. Stock

| # | Assumption | Rationale |
|---|---|---|
| A17 | Stock is **reserved at order creation** and returned when the order expires or is refunded. | Prevents overselling while the customer pays. It is also the reason for the 10-minute expiry. |
| A18 | If `allowSellingWhenOutOfStock = true`, `inStock` may go negative. A negative value means units on backorder. Returning stock restores the same quantity. | Symmetric, simple and lossless. |
| A19 | If `allowSellingWhenOutOfStock = false` and `inStock < quantity`, the whole order is rejected (`409 INSUFFICIENT_STOCK`) and nothing is reserved. | Atomicity: no half-reserved orders. |
| A20 | Quantity per line: integer 1 to 99. Maximum 20 distinct products per order. The same product cannot appear twice (quantities are merged by the client or rejected). | Basic abuse and sanity limits. |

## 5. Payment and expiry

| # | Assumption | Rationale |
|---|---|---|
| A21 | Payment statuses: `pending`, `failed`, `paid`, `expired`, `refunded`. | Spec mentions `expired`; others are needed for success, failure and refund. |
| A22 | A **failed** payment attempt does not close the order. The customer can retry until the 10-minute deadline. | Realistic: cards get declined, users retry. |
| A23 | The deadline is fixed at `createdAt + 10 min` **[config]**. Failed attempts do not extend it. | Matches "10 minutes after its creation". |
| A24 | A payment attempt made after the deadline is rejected (`409 ORDER_EXPIRED`), even if the scheduler has not yet written `expired`. The API also reports `expired` for any unpaid order past its deadline. | The customer never sees a stale `pending`. |
| A25 | Expiry is performed by a scheduled background job, independent of any browser or API request. | Spec requirement. |
| A26 | Paying an already paid order is idempotent (returns the existing result). Paying an expired or refunded order is a `409`. | Safe double-click and retry behaviour. |
| A43 | Every payment attempt, successful or not, is stored in the `payments` ledger, and every status change (including each failed retry) is appended to the order's `statusHistory` with the real previous status. | Audit trail; needed to explain what happened to an order. |
| A44 | Declined simulated payments return HTTP 200 with the order in status `failed`. HTTP errors are reserved for requests that cannot be processed (expired, already refunded, not found). | A declined card is a normal business outcome, not a client error. |
| A45 | A read-only `GET /customers/profile?email=` stands in for an authenticated session: it returns the customer's name, delivery country, currency and still-usable coupons so the UI can show prices and suggest coupons. It is protected only by knowing the email, like every other endpoint (A1, A3). | Authentication is out of scope, but the UI cannot show prices without knowing the customer's currency. In production this data comes from the session. |
| A46 | `POST /orders/quote` previews price, discount, VAT and total with the same code as order creation. It reserves nothing and does not check stock; stock is decided atomically when the order is created. | The customer should see the exact total before committing; a preview that held stock would defeat the 10-minute reservation rule. |
| A47 | `GET /orders/:id/emails` exposes the simulated mailbox of an order so the asynchronous confirmation can be seen in the UI. | A demo aid for the simulated mail provider; it would not exist with a real provider. |
| A42 | The deadline instant itself counts as expired: payment is allowed while `now < expiresAt`, and the scheduler picks orders with `expiresAt <= now`. | One consistent boundary in code and in database filters. |

## 6. Customer counters

| # | Assumption | Rationale |
|---|---|---|
| A27 | `completedOrdersCount` is incremented when payment succeeds. | "Completed" is interpreted as paid. |
| A28 | `abandonedOrdersCount` is incremented when an order expires unpaid. | Direct meaning of "abandoned". |
| A29 | A refund does **not** decrement `completedOrdersCount`. | The order was completed historically; refunds are tracked separately. |

## 7. Notifications

| # | Assumption | Rationale |
|---|---|---|
| A30 | The confirmation email goes to the customer's email on file. | Spec. |
| A31 | A refund confirmation email is also sent (not required by spec, small addition using the same mechanism). | Natural expectation; costs one handler. |
| A32 | No email is sent for expiry or failed payments in this iteration. The `OrderExpired` event is still emitted for future use. | Not required; avoids notification spam. |
| A33 | Email delivery is at-least-once with a deduplication key, so the customer receives each email once in practice. | Retries must not cause duplicates. |

## 8. Refunds

| # | Assumption | Rationale |
|---|---|---|
| A34 | A refund is allowed only for `paid` orders, once, and always for the full amount. | Spec: full refund only. |
| A35 | Refund processing is simulated and completes immediately (`refunded`). | "Simulated locally". |
| A36 | No time limit on refunds. | None specified. A real business would add a window. |

## 9. Data and API behaviour

| # | Assumption | Rationale |
|---|---|---|
| A37 | Orders list is sorted by newest first, with cursor-based pagination (default 20, max 100). | Stable under concurrent inserts, scales better than offset pagination. |
| A38 | Mutating endpoints accept an optional `Idempotency-Key` header; repeating a request with the same key returns the original response. | Protects against double submits and client retries. |
| A39 | Existing data structures are **extended**, not replaced: orders have their own collections; the coupon gains `redeemedByOrderId`; `id` maps to Mongo `_id` (string). | Spec allows extending structures. |
| A40 | Seed data contains customers and products that cover: GB/GBP, IE/EUR, GB/EUR, missing price in one currency, out-of-stock, backorder allowed, category and global coupons, expired coupon. | Needed to demonstrate and test every rule. |

## 10. Out of scope (deliberately)

Authentication, customer and product management, partial refunds, shipping and fulfilment, multiple coupons, real payment and email providers, multi-language UI, accessibility audit beyond semantic HTML.
