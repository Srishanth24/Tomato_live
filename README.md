# Tomato Live

Tomato Live is an order dispatch and live tracking API. It supports customer orders, signed payment events, restaurant status updates, rider offers, SSE tracking and customer support grounded in order data.

## Architecture

```text
Clients --> Nginx --> Express API instances --> PostgreSQL
                   |          |                    |
                   |          +--> Redis GEO        +--> Dispatch outbox
                   |          +--> Redis Pub/Sub           |
                   |          +--> Rate limits           v
                   +-- SSE <--+                    BullMQ worker
                                                        |
                                                        +--> Redis / PostgreSQL
```

Node.js ES modules, Express, Prisma, PostgreSQL, Redis, BullMQ, Zod, JWT, bcrypt and Swagger UI form the backend. PostgreSQL is authoritative for orders, payments, offers and assignments. Redis holds fresh locations, queues, rate limits and cross-process tracking messages.

## Local setup

Install Node.js 24 and Docker Compose. In PowerShell from the project directory:

```powershell
Copy-Item .env.example .env
# Set a private JWT_SECRET of at least 32 characters in .env.
docker compose up -d
npm ci
npm run db:generate
npm run db:deploy
npm start
```

In another terminal run `npm run worker`. Configure `DATABASE_URL` and `REDIS_URL` to match the local services. The local Compose defaults are for development only. Never commit `.env`.

## API

Swagger UI is at `/docs` and its specification at `/docs/openapi.json`. `/health` reports liveness and `/health/ready` checks PostgreSQL and Redis.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/auth/register`, `POST /api/auth/login` | Customer registration and JWT login |
| `POST /api/orders`, `GET /api/orders`, `GET /api/orders/:id` | Create or read owned orders |
| `POST /api/orders/:id/status` | Authorized status transition |
| `GET /api/orders/:id/track` | Customer-owned SSE stream |
| `POST /api/riders/:id/location`, `PUT /api/riders/:id/availability` | Rider location and availability |
| `GET /api/riders/:id/offers` | Rider's pending offers |
| `POST /api/riders/:id/offers/:offerId/accept` or `/reject` | Respond to an offer |
| `POST /api/payments/webhook` | Signed payment event |
| `POST /api/support/ask` | Grounded customer support |
| `POST /api/eval/actors` | Assessment actors, disabled by default |

Use bearer JWTs for protected routes and an `Idempotency-Key` for order creation. A matching retry returns the original order. A different payload using the same customer key conflicts.

## Order and dispatch guarantees

`PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED`. Customers can cancel before acceptance and restaurants before pickup. Acceptance requires a successful payment. Each transition writes history in the same transaction. READY also writes the dispatch outbox entry atomically.

The worker reconciles the outbox and ranks fresh nearby riders using Redis GEO and straight-line distance. It creates a 30-second offer, reserves capacity for pending offers and moves to another candidate after rejection or expiry. Order and rider row locks protect assignment and capacity checks. Unique database constraints protect customer idempotency keys, provider event IDs and order/rider offers. Serializable payment and status transactions retry bounded transient conflicts with jitter.

Webhook verification uses HMAC-SHA256 over the timestamp, a dot and the exact raw request bytes. It checks the five-minute window and compares digests timing-safely. Payment event deduplication and order payment status commit together. A payment never accepts the order for the restaurant.

Support tools retrieve only customer-owned data. The provider receives verified tool results, and the server renders verified fields into the answer. Missing keys, provider failures and timeouts use the deterministic fallback. Set `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` and `OPENAI_TIMEOUT_MS` for an OpenAI-compatible provider supporting tool calls.

## Tests and load

Approved audit remediation and its evidence are tracked in `docs/FINAL_AUDIT.md`. Run operational recovery, persistence and backup/restore checks only through the disposable harness `node scripts/verify-operations.js`. See `docs/OPERATIONS_RUNBOOK.md` for private backup handling and deployment recovery procedures.

The remediation verification passed 62/62 tests twice and 11 production recovery checks. Latest measurements are in `docs/PERFORMANCE_REPORT.md` and `docs/remediation-verification.json`. Remaining limits, including external LLM quota exhaustion and migration-tool advisories, are recorded explicitly.

```powershell
npm test
npm run simulate:assessment
```

Additional isolated scenarios use the same runner.

```powershell
$env:ASSESSMENT_SCENARIO='g2'
npm run simulate:assessment
$env:ASSESSMENT_SCENARIO='contention'
npm run simulate:assessment
$env:ASSESSMENT_SCENARIO='sustained'
npm run simulate:assessment
Remove-Item Env:ASSESSMENT_SCENARIO
```

The contention scenario uses two dispatch workers and creates 300 orders in a burst. The sustained scenario creates 300 orders across fifteen minutes, keeps ten SSE streams open and uses one-hour actor tokens for the duration. `SIM_REPORT_PATH` saves JSON results and API CPU/memory/connection samples. The default scenario remains the two-minute evaluator run. The original G2 simulator uses the actual HTTP APIs and stops after assignment without delivery completion.

Both commands require PostgreSQL and Redis. They create a unique database and Redis namespace, run committed migrations, and clean up their own data. The PostgreSQL account needs permission to create and drop databases. Set `TEST_DATABASE_ADMIN_URL` to use a separate maintenance connection. The assessment runner launches its own API and worker and enables the actor endpoint only for that isolated run.

The assessment creates 300 orders over two minutes with 100 riders of capacity two. Riders ping every five seconds. Payment, status and acceptance requests overlap, with simulated pickup and delivery delays. A separate offer is deliberately allowed to expire before a late acceptance attempt. Results include historical capacity checks and READY-to-assignment latency. The probe is excluded from order totals. See `docs/assessment-load-results.json` for the recorded run.

The local assessment recorded 300 created, paid, READY, assigned and delivered orders. There were zero unassigned orders, duplicate assignments, capacity violations, unexpected request failures or failed BullMQ jobs. The late acceptance returned 409. Dispatch latency was 656 ms p50, 1,106 ms p95 and 1,163 ms p99. The API reported 338 transaction retries across 18,707 requests. These measurements describe the local run only.

The original 200-order scenario remains available through `npm run simulate`. It requires a running API and worker with assessment actors enabled. Run it only against dedicated data.

## Deployment

For a small assessment deployment, use one VM with Docker Compose for the API, worker, PostgreSQL, Redis and Nginx. This minimizes operational complexity but is a single failure domain. Use persistent disks and encrypted off-host PostgreSQL backups, monitor disk space and restore backups regularly. For higher availability, move the databases to managed services and run API and worker replicas separately.

```powershell
Copy-Item .env.production.example .env.production
# Replace CHANGE_ME values, including URL-encoded credentials in both URLs.
# Generate a private JWT_SECRET, for example with node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))".
docker compose --env-file .env.production -f compose.production.yml config --quiet
docker compose --env-file .env.production -f compose.production.yml up -d --build
docker compose --env-file .env.production -f compose.production.yml ps
curl.exe http://localhost:8080/health/ready
curl.exe http://localhost:8080/docs/openapi.json
```

Compose runs `prisma migrate deploy` as a one-shot service before starting the API and worker. The production image runs as the non-root Node user. PostgreSQL and Redis have no published ports. Nginx disables buffering for SSE and uses a one-hour read timeout. Terminate TLS at Nginx or a trusted upstream load balancer before exposing the service publicly. Configure forwarded headers to match that topology. Restrict access to the proxy port with a firewall.

Set `CORS_ORIGINS` to comma-separated exact browser origins. `PROXY_IP`, `APP_SUBNET` and `TRUST_PROXY` must agree if the default subnet conflicts with your host. Trust only the actual proxy address. Set `DATABASE_URL`, `REDIS_URL`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET` and `PAYMENT_WEBHOOK_SECRET` through a secret manager or the ignored environment file. Keep URL credentials consistent with the service passwords. Optional controls are listed in `.env.production.example` and `.env.example`.

For assessment, set `PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test` and temporarily set `ENABLE_EVAL_ACTORS=true` if the evaluator needs to create actors. The actor endpoint is unauthenticated when enabled. Disable it after assessment. Use a private payment-provider secret for a public production deployment.

To deploy an update, rebuild and run the same `up -d --build` command. Inspect migration and service logs with `docker compose --env-file .env.production -f compose.production.yml logs migrate api worker`. Never use `down -v` on a deployed database.

For an isolated assessment deployment with actors enabled, set `SMOKE_BASE_URL` and the matching `PAYMENT_WEBHOOK_SECRET`, then run `node scripts/smoke-deployment.js` from the source checkout. It creates test records and checks the proxy, payment, worker and SSE path. Do not run it against a live customer database.

## Limitations

Tracking now shares a Redis subscriber per API process and enforces configurable user, order and process limits. It disconnects clients that exceed SSE byte/event bounds or the drain deadline. Live updates include recalculated `eta_minutes`, with null after delivery/cancellation or unavailable location evidence.

Completed and failed queue retention is bounded by count and age. Worker reconciliation scans READY unassigned orders in batches and uses one reusable repair job identity per order. PostgreSQL checks remain authoritative if retained job IDs disappear.

Pickup and delivery require an assigned rider. A late successful payment on a cancelled order is recorded as a real payment, leaves the order cancelled and returns `reviewRequired=true`, `refundIssued=false`. No refund integration or automated review queue exists.

Offer acceptance checks a recently read Redis location and verifies its age again inside the PostgreSQL transaction after acquiring rider capacity locks. Redis and PostgreSQL do not share an atomic transaction. Availability/capacity and assignment remain protected by PostgreSQL. Location writes use a Redis-side deadline and monotonic last-seen check to reject obsolete delayed pings. Host clocks should be synchronized.

ETA uses straight-line distance and configured speed, without road routing or traffic. Redis Pub/Sub is ephemeral, so reconnecting clients receive a fresh snapshot. A single VM provides no high availability. Live deployment, TLS and external provider access must be verified in the target environment.

The Prisma CLI dependency tree currently reports high-severity npm advisories. The runtime image removes the affected CLI packages. The migration image retains the CLI and should run only trusted migrations. Review compatible Prisma upgrades before public deployment.
