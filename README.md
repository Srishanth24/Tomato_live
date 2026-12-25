# Tomato Live

[![CI](https://github.com/Srishanth24/Tomato_live/actions/workflows/ci.yml/badge.svg)](https://github.com/Srishanth24/Tomato_live/actions/workflows/ci.yml)

Tomato Live is a food ordering, rider dispatch and live tracking platform. Customers order from restaurant menus, kitchens manage their queues, riders manage deliveries, and operators review dispatch escalations. The Express API uses PostgreSQL and Redis. The optional React app includes a separate assessment Demo Lab.

**Public deployment is pending.** GitHub Actions passed on the pre-upgrade submission revision `72e4d19eda6bf597d328ffe3befab9e47403e401`. Product upgrade results come from local verification. [Baseline CI run](https://github.com/Srishanth24/Tomato_live/actions/runs/51776999719).

### Main features

- Server-priced checkout with historical line items and customer-scoped idempotency.
- Role-scoped workspaces, payment-gated preparation, asynchronous dispatch with bounded re-offer rounds and operator escalation.
- Live ETA, evidence-based support and a signed mock payment and refund lifecycle.

## Start here for assessment

Install Git and Node.js 24, and start Docker Desktop or Docker Engine with Compose v2. Clone the repository and install both packages before the isolated browser walkthrough.

```sh
git clone https://github.com/Srishanth24/Tomato_live.git
cd Tomato_live
npm ci
npm --prefix frontend ci
```

Before running the browser walkthrough, use installed Microsoft Edge on Windows or install Playwright Chromium:

```sh
cd frontend
npx playwright-core install chromium
cd ..
```

```sh
npm --prefix frontend run smoke
```

Set `PLAYWRIGHT_BROWSER` if you use another installed Chromium executable. Allow a few minutes for initial builds and at least 30 seconds for the offer-expiry check. Look for `Browser smoke passed`. The runner creates and removes a disposable Compose stack with a fresh database, queue, API, worker, Nginx and browser session. It needs no project environment file, live provider account or shared test credentials.

For manual testing, begin with [local setup](#local-setup) and [Demo Lab](#demo-workflow). For the assessment discussion, see the [walkthrough guide](docs/WALKTHROUGH_GUIDE.md) and [architecture diagrams](ARCHITECTURE.md). Submission evidence is in the [checklist](docs/SUBMISSION_CHECKLIST.md), [AI usage log](AI_USAGE_LOG.md), [audit](docs/FINAL_AUDIT.md), [test report](docs/TEST_REPORT.md) and [load measurements](docs/PERFORMANCE_REPORT.md).

| Requirement | Implementation |
| --- | --- |
| M1 | JWT roles, owned resources, customer registration and operator-only admin provisioning |
| M2 | Validated state machine, customer-scoped idempotency and transactional history |
| M3 | Redis GEO, five-second rider pings and 60-second freshness |
| M4 | BullMQ worker, outbox recovery, 30-second offers and locked assignment |
| M5 | Owned SSE tracking, dynamic ETA and terminal-order privacy |
| M6 | Timestamp-bound raw-body HMAC, idempotent payment and payment-gated acceptance |
| M7 | Owned support tools, evidence-based delay classification and fallback |
| G1 | PostgreSQL integration tests for assignment, capacity and cancellation races |
| G2 | API-driven 100-rider, 200-order simulator |
| Mandatory API documentation | OpenAPI 3.0 validation and Swagger UI at `/docs` |
| Assignment bonus | Redis-backed rate limiting |
| Optional frontend | React role workspaces and local Demo Lab |

## Screenshots

Captured during the isolated browser test with synthetic actors.

![Tomato Live sign-in screen](docs/screenshots/sign-in.png)

[Live tracking and rider workspace screenshot](docs/screenshots/tracking.png)

[Delivered menu checkout from the upgraded browser walkthrough](docs/screenshots/menu-order.png)

## Repository layout

| Path | Purpose |
| --- | --- |
| `src/` | Express routes, services and dispatch worker |
| `prisma/` | PostgreSQL schema and migrations |
| `frontend/` | React UI, browser walkthrough and frontend tests |
| `tests/`, `scripts/` | Backend tests, simulator and operations harness |
| `deploy/`, `compose.production.yml` | Nginx configuration and combined application deployment |
| `docs/`, `ARCHITECTURE.md` | Engineering decisions, reports and submission checklist |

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

Install Node.js 24 and Docker Compose. Clone with `git clone https://github.com/Srishanth24/Tomato_live.git` and enter `Tomato_live`. In PowerShell from the project directory:

```powershell
Copy-Item .env.example .env
# Set a private JWT_SECRET of at least 32 characters in .env.
docker compose up -d --wait
npm ci
npm run db:generate
npm run db:deploy
npm start
```

In another terminal run `npm run worker`. Configure `DATABASE_URL` and `REDIS_URL` to match the local services. The [local environment template](.env.example) matches the Compose defaults, which are for development only. Leave the provider key empty to use fallback. If 5432 or 6379 is occupied, change the mapped port and connection URL together. Never commit `.env`.

On macOS or Linux, use `cp .env.example .env` in place of `Copy-Item`. Visit [API readiness](http://localhost:5000/health/ready) and [Swagger UI](http://localhost:5000/docs/) after starting the API.

## API

Swagger UI is at `/docs` and its specification at `/docs/openapi.json`. `/health` reports liveness and `/health/ready` checks PostgreSQL and Redis.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/auth/register`, `POST /api/auth/login` | Customer registration and JWT login |
| `/api/auth/signup`, `/api/auth/me`, `/api/auth/refresh`, `/api/auth/logout`, `/api/auth/logout-all` | Browser signup, self-profile and session lifecycle |
| `/api/restaurants` and `/api/restaurants/:id/menu` | Restaurant discovery and owned catalog management |
| `/api/restaurants/me/orders`, `/api/orders/:id/preparation` | Kitchen queue and estimated readiness |
| `POST /api/orders`, `GET /api/orders`, `GET /api/orders/:id` | Create or read owned orders |
| `POST /api/orders/:id/status` | Authorized status transition |
| `GET /api/orders/:id/track` | Customer-owned SSE stream |
| `POST /api/riders/:id/location`, `PUT /api/riders/:id/availability` | Rider location and availability |
| `GET /api/riders/:id/offers` | Rider's pending offers |
| `/api/riders/me/offers`, `/api/riders/me/orders` | Own deadlines, assignments and delivery history |
| `POST /api/riders/me/orders/:id/status` | Assigned rider pickup and delivery |
| `POST /api/riders/:id/offers/:offerId/accept` or `/reject` | Respond to an offer |
| `POST /api/payments/webhook` | Signed payment event |
| `POST /api/support/ask` | Grounded customer support |
| `POST /api/eval/actors` | Assessment actors, disabled by default |
| `/api/admin/profiles`, `/api/admin/overview`, `/api/admin/orders/:id/retry-dispatch` | Operator-only onboarding, aggregate status and dispatch retry |

Use bearer JWTs for protected routes and an `Idempotency-Key` for order creation. A matching retry returns the original order. A different payload using the same customer key conflicts.

Ordinary checkout takes `{"restaurantId":"...","items":[{"menuItemId":"...","quantity":2}]}` plus optional delivery coordinates. The server snapshots current menu prices. A total-only request is reserved for isolated environments with both `ASSESSMENT_MODE=true` and `ENABLE_EVAL_ACTORS=true`.

### Exact evaluator hooks

`POST /api/eval/actors` is disabled by default. On the isolated assessment stack, enable `ENABLE_EVAL_ACTORS=true` and set `ASSESSMENT_MODE=true` when running Compose in production mode. The default throttle is three requests per client IP per five minutes. `RATE_LIMIT_EVAL_MAX` accepts 1–10 and `RATE_LIMIT_EVAL_WINDOW_SECONDS` accepts 60–3600.

```json
{"riders":100,"restaurants":1,"customers":1,"near":{"lat":17.385,"lng":78.4867},"rider_capacity":2}
```

The unwrapped 201 response has these fields. The endpoint supplies usable IDs and bearer JWTs.

```json
{"riders":[{"id":"rider-id","token":"rider-jwt","capacity":2}],"restaurants":[{"id":"restaurant-id","token":"restaurant-jwt"}],"customers":[{"id":"customer-id","token":"customer-jwt"}]}
```

`GET /api/riders/:id/offers` with the rider bearer token returns `{"offers":[{"offer_id":"offer-id","order_id":"order-id"}]}`. Order JSON includes `id`, `status` and `total`.

`POST /api/payments/webhook` takes `{"id":"evt-unique","type":"payment.succeeded","data":{"order_id":"order-id","amount":100}}`. Sign the exact `<timestamp>.<raw body>` bytes with HMAC-SHA256 and send `X-Signature: t=<unix seconds>,v1=<hex digest>`. The isolated evaluator secret is `whsec_aiopen_r2_test`. Use `node scripts/demo-payment.js ORDER_ID 100` for the signed loopback example.

To sign in after customer registration, send `{"email":"customer@example.test","password":"YOUR_PRIVATE_PASSWORD"}` to `POST /api/auth/login`. Use `data.accessToken` as a bearer credential. Read a live stream with `curl -N -H "Authorization: Bearer CUSTOMER_JWT" http://localhost:5000/api/orders/ORDER_ID/track`. Use `curl.exe` on Windows. The stream closes when the JWT expires.

## Order and dispatch guarantees

`PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED`. Customers can cancel before acceptance and restaurants before pickup. Acceptance requires a successful payment. Each transition writes history in the same transaction. READY also writes the dispatch outbox entry atomically.

The worker reconciles the outbox and ranks fresh nearby riders using Redis GEO and straight-line distance. It sends offers only after `READY`. Each offer expires after 30 seconds and reserves capacity while pending. PostgreSQL persists a cooldown, bounded rounds and an explicit exhaustion reason. Order and rider row locks protect assignment and capacity. Unique constraints protect customer idempotency keys, provider event IDs and order/rider/round offers. Serializable payment and status transactions retry transient conflicts with bounded jitter.

Webhook verification uses HMAC-SHA256 over the timestamp, a dot and the exact raw request bytes. It checks the five-minute window and compares digests timing-safely. Payment event deduplication and order payment status commit together. A payment never accepts the order for the restaurant.

Support tools retrieve only customer-owned data. The provider receives verified tool results, and the server renders verified fields into the answer. Missing keys, provider failures and timeouts use the deterministic fallback. Set `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` and `OPENAI_TIMEOUT_MS` for an OpenAI-compatible provider supporting tool calls.

The project author reports a successful manual test with the external LLM provider. The saved automated evidence covers tool calling against a local protocol-compatible provider. The external test's tool calls and answers to “Where is my order?” and “Why is my order late?” could not be confirmed from the available records. See the [AI support test evidence](docs/TEST_REPORT.md#ai-support-verification).

## Tests and load

Approved audit remediation and its evidence are tracked in `docs/FINAL_AUDIT.md`. Run operational recovery, persistence and backup/restore checks only through the disposable harness `node scripts/verify-operations.js`. See `docs/OPERATIONS_RUNBOOK.md` for private backup handling and deployment recovery procedures.

The [test report](docs/TEST_REPORT.md) records the latest full suites, OpenAPI validation, browser walkthrough and 11 production recovery checks. Benchmark runs and their raw evidence are in the [performance report](docs/PERFORMANCE_REPORT.md). The [known limitations](docs/KNOWN_LIMITATIONS.md) record the earlier external LLM quota error, the scope of the later manual verification and migration-tool advisories.

```powershell
npm test
npm run lint
npm --prefix frontend run lint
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

The latest local evaluator run created and delivered 300 orders with 100 riders of capacity two, five-second location pings and paced creation over two minutes. Dispatch p95 was **1,112 ms**, compared with **1,174 ms** in the prior submission run. It recorded zero unexpected request failures, duplicate assignments and capacity violations. The explicit late-offer probe returned 409. [Current evaluator JSON](docs/upgrade-verified-evaluator.json) · [Benchmark comparisons](docs/PERFORMANCE_REPORT.md).

The original 200-order scenario remains available through `npm run simulate`. It requires a running API and worker with assessment actors enabled. Run it only against dedicated data.

## Deployment

For a small assessment deployment, use one VM with Docker Compose for the API, worker, PostgreSQL, Redis and Nginx. This minimizes operational complexity but is a single failure domain. Use persistent disks and encrypted off-host PostgreSQL backups, monitor disk space and restore backups regularly. For higher availability, move the databases to managed services and run API and worker replicas separately.

```powershell
Copy-Item .env.production.example .env.production
# Replace CHANGE_ME values, including URL-encoded credentials in both URLs.
# Generate a private JWT_SECRET, for example with node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))".
docker compose --env-file .env.production -f compose.production.yml config --quiet
docker compose --env-file .env.production -f compose.production.yml up -d --build --wait
docker compose --env-file .env.production -f compose.production.yml ps
curl.exe http://localhost:8080/health/ready
curl.exe http://localhost:8080/docs/openapi.json
```

Nginx serves the built React app at `http://127.0.0.1:8080/`, including SPA fallback for deep links, and forwards API, docs, health and SSE on the same origin. Set up HTTPS on the host before exposing it. Use `cp .env.production.example .env.production` on macOS/Linux where PowerShell examples use Copy-Item.

Compose runs `prisma migrate deploy` as a one-shot service before starting the API and worker. The production image runs as the non-root Node user. PostgreSQL and Redis have no published ports. Nginx disables buffering for SSE and uses a one-hour read timeout. Terminate TLS at Nginx or a trusted upstream load balancer before exposing the service publicly. Configure forwarded headers to match that topology. Restrict access to the proxy port with a firewall.

Set `CORS_ORIGINS` to comma-separated exact browser origins. `PROXY_IP`, `APP_SUBNET` and `TRUST_PROXY` must agree if the default subnet conflicts with your host. Trust only the actual proxy address. Set `DATABASE_URL`, `REDIS_URL`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET` and `PAYMENT_WEBHOOK_SECRET` through a secret manager or the ignored environment file. Keep URL credentials consistent with the service passwords. Optional controls are listed in `.env.production.example` and `.env.example`.

For isolated assessment set `ASSESSMENT_MODE=true`, `PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test` and `ENABLE_EVAL_ACTORS=true`. The actor endpoint is unauthenticated within its bounded throttle. Keep real users and payments in a separate database. Ordinary production leaves both flags false and uses a private webhook secret. See the [HTTPS and uptime runbook](docs/OPERATIONS_RUNBOOK.md).

For the product upgrade, back up PostgreSQL and pause the old API and worker during migration so both versions do not write offers against different round assumptions. Rebuild and run the same `up -d --build --wait` command. Inspect migration and service logs with `docker compose --env-file .env.production -f compose.production.yml logs migrate api worker`. Preserve both data volumes. See the [upgrade steps](docs/PRODUCT_UPGRADE.md#release-and-rollback).

For an isolated assessment deployment with actors enabled, set `SMOKE_BASE_URL` and the matching `PAYMENT_WEBHOOK_SECRET`, then run `node scripts/smoke-deployment.js` from the source checkout. It creates test records and checks the proxy, payment, worker and SSE path. Do not run it against a live customer database.

## Limitations

Tracking now shares a Redis subscriber per API process and enforces configurable user, order and process limits. It disconnects clients that exceed SSE byte/event bounds or the drain deadline. Live updates include recalculated `eta_minutes`, with null after delivery/cancellation or unavailable location evidence.

Completed and failed queue retention is bounded by count and age. Worker reconciliation scans READY unassigned orders in batches and uses one reusable repair job identity per order. PostgreSQL checks remain authoritative if retained job IDs disappear.

Pickup and delivery require an assigned rider. Cancellation after successful payment, or a successful payment arriving after cancellation, creates a mock refund request. Signed mock refund events record `PROCESSED` or `FAILED`. The legacy late-payment response retains `reviewRequired=true` and `refundIssued=false`. The application moves no real money.

Offer acceptance checks a recently read Redis location and verifies its age again inside the PostgreSQL transaction after acquiring rider capacity locks. Redis and PostgreSQL do not share an atomic transaction. Availability/capacity and assignment remain protected by PostgreSQL. Location writes use a Redis-side deadline and monotonic last-seen check to reject obsolete delayed pings. Host clocks should be synchronized.

ETA uses straight-line distance and configured speed, without road routing or traffic. Redis Pub/Sub is ephemeral, so reconnecting clients receive a fresh snapshot. A single VM provides no high availability. Live deployment, TLS and external provider access must be verified in the target environment.

The Prisma CLI dependency tree currently reports high-severity npm advisories. The runtime image removes the affected CLI packages. The migration image retains the CLI and should run only trusted migrations. Review compatible Prisma upgrades before public deployment.

## Frontend

The independent React/TypeScript frontend is in `frontend/`. Install its locked dependencies separately. The Vite development server proxies same-origin `/api` requests, including the authenticated tracking stream.

```powershell
npm --prefix frontend ci
Copy-Item frontend/.env.example frontend/.env.local
npm start
```

Run the following in separate terminals. PostgreSQL, Redis and committed migrations must already be available as described above.

```powershell
npm run worker
npm --prefix frontend run dev
```

Open the URL printed by Vite. `VITE_API_BASE_URL` defaults to `/api` and may be set to the full API prefix, including `/api`. Prefer the same origin for browser cookie refresh. An alternate same-site API origin requires explicit CORS configuration. `VITE_DEV_API_ORIGIN` controls the local proxy target. `VITE_ENABLE_DEMO` defaults to false and is available in Vite development only. Keep signing keys and service credentials in the backend environment.

| Account | Workspace |
| --- | --- |
| Customer | Restaurant discovery, menu and cart, server-priced checkout, order history, payment and mock refund status, tracking and support |
| Restaurant | Owned menu, incoming and paid orders, preparation estimate, READY, cancellation and history |
| Rider | Self-profile, capacity, availability, five-second location pings, offer deadlines, assigned pickup and delivery, and delivery history |
| Admin | Operator-created login, approved staff provisioning, aggregate operating counts and exhausted dispatch retries |
| Demo | Separate customer, restaurant and rider tokens, real workflow and optional manual rider pings |

The evaluator offer response contains only offer and order IDs. The rider workspace uses its self-offer endpoint to show the server deadline. OpenStreetMap tiles require network access and retain attribution. The browser keeps a short-lived access token in session storage and rotates its refresh credential through an HttpOnly cookie. Logout revokes refresh access. Issued bearer tokens remain valid until their expiration.

### Demo workflow

Use an isolated backend. Set `ASSESSMENT_MODE=true` and `ENABLE_EVAL_ACTORS=true` in the backend environment and restart the API. Set `VITE_ENABLE_DEMO=true` in `frontend/.env.local` and restart Vite. Open Demo Lab from the sign-in screen and provision one set of actors. The API enforces a provisioning cooldown. See the [two-minute demo script](docs/DEMO_SCRIPT.md).

1. Create a demo order, keeping the known demo restaurant ID and setting the total.
2. Use the displayed order ID and your order total with the loopback-only payment helper. The helper uses the backend environment to sign the existing webhook and can be retried with the same arguments.
3. In the Restaurant tab, accept the paid order and mark it READY.
4. In the Rider tab, start demo location pings, wait for the offer and accept it.
5. Watch the customer tracking panel, then return to Restaurant to confirm pickup and delivery. Ask support about the payment or delivery.

```powershell
node scripts/demo-payment.js ORDER_ID TOTAL
```

Use `DEMO_API_ORIGIN` for a different loopback HTTP port. Keep the server-side payment secret in the backend environment. The demo session expires when its actor JWTs expire.

### Admin provisioning

Use the CLI only with operator access to the intended database. It accepts a password of 16–72 bytes over stdin and refuses duplicate email addresses. Admins sign in through the same login endpoint and can create restaurant and rider profiles from Operations. Their API access is limited to aggregate operations and explicit dispatch retries. Admin creation remains CLI-only.

```powershell
Read-Host -MaskInput 'New admin password' | npm run --silent admin:create -- ops@example.test
```

```bash
read -rs -p 'New admin password: ' admin_password
printf '%s' "$admin_password" | npm run --silent admin:create -- ops@example.test
unset admin_password
```

Use normal registration for customers. Restaurant and rider test tokens come from the isolated actor hook or Demo Lab. The actor hook never provisions admins.

### Build, deploy and verify

```powershell
npm --prefix frontend run typecheck
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix frontend run smoke
```

The browser smoke command requires Docker Compose and Microsoft Edge on Windows, or `PLAYWRIGHT_BROWSER` pointing to a compatible Chromium executable. It starts the production backend and worker in a disposable Compose project, runs the Vite demo and cleans up that project's containers and volumes. It does not require the live model provider.

The walkthrough checks delivery with all three demo actors, then exercises cancellation, offer rejection and real offer expiry in separate orders. It also checks the actor provisioning cooldown, session reload, invalid order amounts, payment signature and replay rules, authorization and mobile navigation.

Production Compose serves the built frontend and API together. Production bundles exclude Demo Lab. For optional split hosting, configure `VITE_API_BASE_URL` at build time and restrict backend CORS to the frontend origin.

If these gaps become product requirements, the smallest backend additions would be an ownership-scoped restaurant order list, a self-profile lookup for the authenticated rider, and an authoritative `expires_at` value on the existing offers response. Those changes are outside this frontend and require their own API contract tests.
