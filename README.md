# Tomato Live

[![CI](https://github.com/Srishanth24/Tomato_live/actions/workflows/ci.yml/badge.svg)](https://github.com/Srishanth24/Tomato_live/actions/workflows/ci.yml)

Tomato Live is an order dispatch and live tracking platform. Its React app provides customer, restaurant and rider workspaces backed by an Express API, PostgreSQL and Redis.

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

**Public deployment is pending.** GitHub Actions passed for application commit `187f87484e5153fa0317f2c61d6b3c30ed558c03`. The same commit passed a fresh GitHub clone and local browser walkthrough. [Verified CI run](https://github.com/Srishanth24/Tomato_live/actions/runs/51775261701).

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

The worker reconciles the outbox and ranks fresh nearby riders using Redis GEO and straight-line distance. It creates a 30-second offer, reserves capacity for pending offers and moves to another candidate after rejection or expiry. Order and rider row locks protect assignment and capacity checks. Unique database constraints protect customer idempotency keys, provider event IDs and order/rider offers. Serializable payment and status transactions retry bounded transient conflicts with jitter.

Webhook verification uses HMAC-SHA256 over the timestamp, a dot and the exact raw request bytes. It checks the five-minute window and compares digests timing-safely. Payment event deduplication and order payment status commit together. A payment never accepts the order for the restaurant.

Support tools retrieve only customer-owned data. The provider receives verified tool results, and the server renders verified fields into the answer. Missing keys, provider failures and timeouts use the deterministic fallback. Set `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` and `OPENAI_TIMEOUT_MS` for an OpenAI-compatible provider supporting tool calls.

The project author reports a successful manual test with the external LLM provider. The saved automated evidence covers tool calling against a local protocol-compatible provider. The external test's tool calls and answers to “Where is my order?” and “Why is my order late?” could not be confirmed from the available records. See the [AI support test evidence](docs/TEST_REPORT.md#ai-support-verification).

## Tests and load

Approved audit remediation and its evidence are tracked in `docs/FINAL_AUDIT.md`. Run operational recovery, persistence and backup/restore checks only through the disposable harness `node scripts/verify-operations.js`. See `docs/OPERATIONS_RUNBOOK.md` for private backup handling and deployment recovery procedures.

The [test report](docs/TEST_REPORT.md) records the latest full suites, OpenAPI validation, browser walkthrough and 11 production recovery checks. Benchmark runs and their raw evidence are in the [performance report](docs/PERFORMANCE_REPORT.md). The [known limitations](docs/KNOWN_LIMITATIONS.md) record the earlier external LLM quota error, the scope of the later manual verification and migration-tool advisories.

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

The assessment creates 300 orders over two minutes with 100 riders of capacity two. Riders ping every five seconds. Payment, status and acceptance requests overlap, with simulated pickup and delivery delays. A separate offer is deliberately allowed to expire before a late acceptance attempt. Results include historical capacity checks and READY-to-assignment latency. The probe is excluded from order totals. In the final evaluator run, all 300 were delivered, with no duplicates, capacity violations, unexpected failures or failed queue jobs. Measured dispatch p95 was **1,174 ms**. See [the evaluator JSON](docs/submission-evaluator.json) and [other scenarios](docs/PERFORMANCE_REPORT.md).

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

To deploy an update, rebuild and run the same `up -d --build --wait` command. Inspect migration and service logs with `docker compose --env-file .env.production -f compose.production.yml logs migrate api worker`. Never use `down -v` on a deployed database.

For an isolated assessment deployment with actors enabled, set `SMOKE_BASE_URL` and the matching `PAYMENT_WEBHOOK_SECRET`, then run `node scripts/smoke-deployment.js` from the source checkout. It creates test records and checks the proxy, payment, worker and SSE path. Do not run it against a live customer database.

## Limitations

Tracking now shares a Redis subscriber per API process and enforces configurable user, order and process limits. It disconnects clients that exceed SSE byte/event bounds or the drain deadline. Live updates include recalculated `eta_minutes`, with null after delivery/cancellation or unavailable location evidence.

Completed and failed queue retention is bounded by count and age. Worker reconciliation scans READY unassigned orders in batches and uses one reusable repair job identity per order. PostgreSQL checks remain authoritative if retained job IDs disappear.

Pickup and delivery require an assigned rider. A late successful payment on a cancelled order is recorded as a real payment, leaves the order cancelled and returns `reviewRequired=true`, `refundIssued=false`. No refund integration or automated review queue exists.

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

Open the URL printed by Vite. `VITE_API_BASE_URL` defaults to `/api` and may be set to the full hosted API prefix, including `/api`. `VITE_DEV_API_ORIGIN` controls the local proxy target. `VITE_ENABLE_DEMO` defaults to false. Only Vite development builds can enable it. Never put signing keys or service credentials in Vite environment variables.

| Account | Workspace |
| --- | --- |
| Customer | Registration, order creation by known restaurant ID, map or coordinate delivery selection, paginated history, order details and payment status, cancellation while placed, authenticated live tracking and support |
| Restaurant | Status transitions and cancellation using a known order ID. The API has no restaurant order list or restaurant-readable order details endpoint. |
| Rider | Availability, browser location, five-second pings, incoming offers and accept/reject. Enter the rider profile ID supplied by your environment. The login contract returns the user ID only. |
| Admin | Operator-created login. No admin dashboard or ownership bypass. |
| Demo | Separate customer, restaurant and rider tokens, real workflow and optional manual rider pings |

The API's offers response contains only offer and order IDs. The rider view leaves expiration decisions to the backend, and shows assignment details only after a successful response. It has no rider load or assignment-history API to query. ETA is the backend's estimate and the map displays current reported coordinates without a route. OpenStreetMap tiles require network access and retain attribution. Session tokens are held in browser session storage for the tab. A 401 or token expiration ends the applicable session.

### Demo workflow

Use an isolated backend. Set `ENABLE_EVAL_ACTORS=true` in the backend environment and restart the API. Set `VITE_ENABLE_DEMO=true` in `frontend/.env.local` and restart Vite. Open Demo Lab from the sign-in screen and provision one set of actors. Provisioning is explicit and the API enforces its own cooldown.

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

Use the CLI only with operator access to the intended database. It accepts a password of 16–72 bytes over stdin, refuses duplicate email addresses and never prints passwords. There is no public admin provisioning route. Use the same login endpoint as other roles. Admins have no customer, restaurant or rider bypass and there are no management routes in this assessment.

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
