# Architecture implementation notes

The [root architecture document](../ARCHITECTURE.md) contains the system, database and workflow diagrams.

Express controllers own HTTP parsing and response formatting. Zod schemas validate every request payload. Services hold authentication, idempotency, transition and payment rules. Repositories isolate the basic user and order queries; the services use Prisma transactions directly for operations whose atomic boundaries matter.

## Idempotent order creation

`Order` has a unique `(customerId, idempotencyKey)` constraint, so keys are scoped to the authenticated customer and concurrent inserts cannot create two orders. Menu checkout compares restaurant, quantities for each item and optional delivery coordinates. The price and item name are snapshotted under shared menu-row locks. The assessment-only total path compares the original total. Matching requests return the existing order and changed payloads return 409.

## State transitions

The service reads the order and checks ownership, role, allowed transition and payment eligibility in a serializable transaction. It updates with the previously read status and payment status as predicates and writes history in that transaction. Thus a successful transition and its audit row commit together; competing updates fail with 409 and cannot silently overwrite an illegal state.

Customers can cancel only their own PLACED orders. The owning restaurant user can cancel before pickup (PLACED, ACCEPTED or READY). Restaurant normal transitions follow PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED; ACCEPTED requires successful payment.

## Payment webhook

Express captures the exact request bytes before JSON parsing. The webhook checks a five minute timestamp window, computes HMAC-SHA256 over the literal timestamp, period and raw bytes, then uses `timingSafeEqual`. A valid `payment.succeeded` event is processed in a serializable transaction: order existence and amount are checked, a Payment row with unique provider event ID is inserted, and payment status changes atomically. A repeated event conflicts on the unique ID and returns an idempotent duplicate result. Payment never changes order fulfillment status. Unknown event types are acknowledged and ignored.

## Dispatch and assignment

When the status transaction moves an order to READY, it inserts a `DispatchOutbox` row in the same PostgreSQL transaction. The HTTP path only attempts a best-effort BullMQ enqueue; the separate worker reconciles unpublished outbox rows, so a Redis outage does not lose dispatch intent. Dispatch jobs use stable BullMQ job IDs and recheck PostgreSQL state, making duplicate jobs harmless.

The worker searches Redis GEO around the restaurant, filters candidates against a Redis last-seen value newer than 60 seconds, then ranks them by distance. PostgreSQL availability, assignments and unexpired pending offers are rechecked under the rider lock. The order lock serializes workers for one order. `(orderId, riderId, round)` prevents reusing a candidate in the same round. The round counts once when an actual rejection or expiration exists, no pending offer remains and there are no untried available candidates from the scan. An untried rider whose capacity disappears before the lock keeps the order in the current round. Waiting persists a retry time and never spends the solicitation budget. Offers remain sequential and expire after 30 seconds. The worker reconciles due orders and can wake on a capacity release.

A blocked paid order stays READY. The operator view lists unassigned READY work and shows explicit exhaustion for completed solicitation rounds. Separate elapsed-wait alerting can use the READY history timestamp and the operational queue. Its threshold depends on the service objective and is deferred. Previously persisted exhaustion records remain available for explicit operator retry.

Preparation estimates do not reserve rider capacity. Predictive GEO lookup is deferred because a candidate can change location, availability or capacity during preparation, and READY must re-rank and validate the candidates anyway. It would add lookups and state without a measured dispatch benefit. The source of truth remains live discovery after READY.

Acceptance locks the order first and rider second in a READ COMMITTED transaction, rechecks offer ownership, expiry, READY/unassigned order state, availability and active assignment count, then updates both offer and assignment atomically. The rider row lock serializes capacity checks across different orders, and subsequent statements observe the latest committed assignment after waiting for that lock. The order update also requires `riderId IS NULL`; two riders cannot both assign the same order. Redis is used for discovery and queue delivery, never as the source of assignment truth.

## Location and tracking

Location pings update Redis GEO and a short lived last-seen key; they do not write rider coordinates to PostgreSQL or alter availability. Dispatch checks the real last-seen timestamp and excludes riders older than 60 seconds even if their GEO member remains. Availability changes are stored in PostgreSQL and remove the rider from GEO when set false.

The SSE endpoint verifies customer ownership before subscribing to an order-specific Redis channel. It sends an initial status/location snapshot and ETA, then status and rider-location events, with a heartbeat every 25 seconds. Each notification is checked against the current PostgreSQL state. A disconnect or JWT expiry removes the subscription, and the process shares one Redis subscriber until the last channel closes. ETA uses Haversine straight-line distance and configurable average speed and overhead. Delivery coordinates are optional on order creation. ETA to the customer is null if unavailable.

## Worker operation

Run the API with `npm start` and the independent queue worker with `npm run worker`. `DISPATCH_WORKER_ENABLED=true` can run the worker in the API process for local single-process development. The worker handles retries, logs failures as structured JSON, reconciles outbox rows and scans expired offers. Both processes close Redis, BullMQ and Prisma resources on shutdown.

## Customer support and delay evidence

People phrase the same question many ways. The LLM interprets intent and chooses the useful order tools and response tone. A location question may need status and a recent rider position. A delay question needs backend classification and supporting evidence. Using a model for selection helps with natural language and follow-up context while the API retains responsibility for every fact.

`POST /api/support/ask` passes the authenticated customer ID into every tool. The tools retrieve owned status, history, payment, assignment, fresh location, ETA, delay evidence and mock refund state. After tool execution, the model returns a JSON selection of retrieved fields and one supported tone. The server validates the order IDs, selected fields and required intent fields, then renders from verified values. This limits free-form conversation and prevents customer data or model prose from becoming unverified facts. If the provider fails, times out, has no key or produces an invalid plan, deterministic fallback renders available owned facts. Delay stays `UNKNOWN` when evidence cannot establish a cause. [Local and external verification evidence](TEST_REPORT.md#ai-support-verification).

Delay classification uses recorded ACCEPTED/READY/PICKED_UP timestamps, dispatch outbox age, BullMQ job state, expired offers, eligible online rider count and available rider location. `CUSTOMER_UNAVAILABLE` is not inferred because no such persisted event exists. Unsupported causes produce `UNKNOWN` with evidence explaining the gap.

## Rate limiting and assessment hook

Login, registration, rider location and customer support limits use Redis Lua counters with expiration, so separate API processes share limits. Redis unavailability rejects a limited request with 503 rather than falling back to process-local counters. The actor provisioning endpoint returns 404 unless `ENABLE_EVAL_ACTORS=true`, caps actor counts, and returns real role-bearing JWTs. Keep the flag disabled outside assessment runs.

## Load simulator

The simulator talks to the API for actor provisioning, order creation, signed payment events, status changes, rider location pings and offer acceptance. It reads PostgreSQL and BullMQ only for verification metrics. It does not call dispatch selection directly. Dispatch latency uses the recorded READY history timestamp and accepted offer response timestamp. These are application and database timestamps, and do not measure the exact commit time. Retry counts come from response headers on payment and status requests received by the simulator.

Payment and status transactions retain serializable isolation. Prisma `P2034` triggers a bounded retry of the entire transaction with exponential backoff and full jitter. Business errors are not retried. The normal payment path avoids reading a missing payment event, and the READY transition inserts its outbox row directly, avoiding a missing-key read before insertion. The transaction commits before Redis publication. Exhausted retries propagate to the existing conflict response.

Each `npm test` invocation creates a disposable PostgreSQL database and a unique Redis namespace. The namespace covers location keys, rate limits, order channels and the BullMQ prefix. Integration tests reject runs without matching isolation settings. The runner removes only its own namespace and database after the child processes exit.
