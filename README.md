# Tomato Live

[![CI](https://github.com/Srishanth24/Tomato_live/actions/workflows/ci.yml/badge.svg)](https://github.com/Srishanth24/Tomato_live/actions/workflows/ci.yml)

Tomato Live handles menu ordering, signed mock payments, rider dispatch, live tracking and customer support. Customers check out at server-calculated prices, kitchens work from an owned queue, riders manage assigned deliveries, and operators handle dispatch escalations.

**Public deployment is pending.** [GitHub Actions run #3](https://github.com/Srishanth24/Tomato_live/actions/runs/51844805801) passed for application commit `3eaf99d0d46f1d7983bd675bc74ae4e00c8780f7`. Later release changes have separate local evidence in the [release report](docs/FINAL_RELEASE.md).

## Start here for assessment

Install Git, Node.js 24, Docker with Compose v2, and Edge or Playwright Chromium. Then run the isolated browser walkthrough.

```sh
git clone https://github.com/Srishanth24/Tomato_live.git
cd Tomato_live
npm ci
npm --prefix frontend ci
npm --prefix frontend exec -- playwright-core install chromium
npm --prefix frontend run smoke
```

The smoke runner provisions a disposable PostgreSQL database, Redis, API, worker and Nginx. It exercises the optional React frontend and the exact evaluator path with synthetic actors. It requires no project environment file or live LLM key. Set `PLAYWRIGHT_BROWSER` to use an existing Chromium executable. The actual offer-expiry check takes at least 30 seconds.

## Local setup

From a terminal in the repository root on Windows:

```powershell
Copy-Item .env.example .env
# Set a private JWT_SECRET and matching local service configuration in .env.
docker compose up -d --wait
npm ci
npm run db:generate
npm run db:deploy
npm start
```

Use `cp .env.example .env` on macOS or Linux. In separate terminals run `npm run worker` and, for the UI, run `npm --prefix frontend ci` followed by `npm --prefix frontend run dev`. See [readiness](http://localhost:5000/health/ready) and [Swagger](http://localhost:5000/docs/). The OpenAPI JSON is at `/docs/openapi.json`.

The [local environment template](.env.example) covers PostgreSQL, Redis, JWT expiry, dispatch controls and provider configuration. Match `DATABASE_URL` and `REDIS_URL` to the running services. Leave the provider key empty to use grounded fallback.

## Demo workflow

| Role | Provisioning |
| --- | --- |
| Customer | Use the browser's signup form or `POST /api/auth/signup`, then sign in. |
| Restaurant / Rider | An operator can provision approved staff in Operations, or use the actor hook on an isolated assessment instance. |
| Administrator | Run `npm run admin:create -- ops@example.test` with database operator access and provide a private password over stdin. The [demo guide](docs/DEMO_SCRIPT.md#operator-account) has secure command examples. |

For Demo Lab, use a separate synthetic backend with `ASSESSMENT_MODE=true` and `ENABLE_EVAL_ACTORS=true`. Set `VITE_ENABLE_DEMO=true` for Vite development and open Demo Lab from sign-in. Provision actors, create an order, and record payment with the displayed loopback helper.

```sh
node scripts/demo-payment.js ORDER_ID TOTAL
```

Accept the paid order as the restaurant, mark it READY, then start rider pings and accept the offer. Watch the customer stream and complete pickup and delivery. See the [two-minute recording script](docs/DEMO_SCRIPT.md). Credentials stay in local environment files.

## Feature status

| Assessment requirement | Implementation |
| --- | --- |
| M1 | JWT roles, resource ownership, customer signup and operator provisioning |
| M2 | Server-priced checkout, isolated legacy checkout, idempotency and transactional history |
| M3 | Redis GEO, five-second pings and 60-second freshness |
| M4 | READY-triggered dispatch, 30-second offers, capacity locking and bounded solicitation rounds |
| M5 | Customer-owned SSE, shared order snapshots, ETA and terminal location privacy |
| M6 | Raw-body HMAC, replay protection, payment gate and mock refunds |
| M7 | Customer-owned tools, grounded delay and status answers, and deterministic fallback |
| G1 | PostgreSQL coverage of concurrent assignment, reservation, cancellation and retry boundaries |
| G2 | API-driven 100-rider load scenarios |
| Mandatory API documentation | Swagger UI and validated OpenAPI 3.0 |
| Assignment bonus | Redis-backed rate limiting |
| Optional frontend | React workspaces and Demo Lab |

## Architecture and API

```text
Browser -> Nginx -> Express API -> PostgreSQL
                     |                |
                     |                +-- transactional outbox
                     +-> Redis GEO / Pub/Sub / BullMQ <- dispatch worker
                     +-> optional LLM with owned-data tools
```

PostgreSQL owns orders, prices, refunds, offers and assignments. The API and BullMQ worker run independently. Dispatch locks the order before the rider. A capacity wait schedules another check in the same round. Actual completed solicitation rounds count toward escalation. SSE notifications trigger a fresh owned snapshot and terminal orders omit live coordinates.

Authenticate protected endpoints with a bearer JWT and use a customer-scoped `Idempotency-Key` for checkout. Ordinary orders send `restaurantId` and `items` containing `menuItemId` and `quantity`. See [API schemas](http://localhost:5000/docs/) and the [architecture diagrams](ARCHITECTURE.md).

### Exact evaluator hooks

Use these three values on the isolated assessment instance:

```dotenv
ASSESSMENT_MODE=true
ENABLE_EVAL_ACTORS=true
PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test
```

`POST /api/eval/actors` accepts this example request:

```json
{"riders":100,"restaurants":1,"customers":1,"near":{"lat":17.385,"lng":78.4867},"rider_capacity":2}
```

The unwrapped 201 response matches the following shape:

```json
{"riders":[{"id":"rider-id","token":"rider-jwt","capacity":2}],"restaurants":[{"id":"restaurant-id","token":"restaurant-jwt"}],"customers":[{"id":"customer-id","token":"customer-jwt"}]}
```

- `POST /api/orders` accepts `{"restaurantId":"restaurant-id","total":100}` under both assessment flags. Supply the customer token and the `Idempotency-Key` header. The response includes `id`, `status` and `total`.
- `POST /api/payments/webhook` accepts `{"id":"evt-unique","type":"payment.succeeded","data":{"order_id":"order-id","amount":100}}`. Sign the exact `timestamp.rawBody` bytes with HMAC-SHA256 and send `X-Signature: t=<unix seconds>,v1=<hex digest>`. Payment alone leaves the order PLACED.
- `POST /api/orders/:id/status` advances paid orders through ACCEPTED, READY, PICKED_UP and DELIVERED.
- `POST /api/riders/:id/location` accepts `latitude` and `longitude`. `GET /api/riders/:id/offers` returns exactly `{"offers":[{"offer_id":"offer-id","order_id":"order-id"}]}`. Accept at `POST /api/riders/:id/offers/:offerId/accept`.
- `GET /api/orders/:id`, `GET /api/orders/:id/track` and `POST /api/support/ask` use the customer token. Use `curl.exe -N` on Windows for SSE.

## Verification and performance

```sh
npm run lint
npm --prefix frontend run lint
npm run format:check
npm run openapi:validate
npm test
npm --prefix frontend test
npm --prefix frontend run build
npm run simulate:assessment
```

The backend tests and simulator use disposable databases and Redis namespaces. The PostgreSQL maintenance user needs permission to create and drop those databases. The local evaluator delivered all 300 orders from 100 riders with capacity two, orders arriving over two minutes, and five-second rider pings. It recorded zero duplicate assignments or capacity violations. READY-to-assignment p50/p95/p99 was 777/1,172/1,229 ms. [Release report](docs/FINAL_RELEASE.md) · [Performance evidence](docs/PERFORMANCE_REPORT.md).

## Screenshots

Captured with synthetic actors in the local browser walkthrough. [Sign-in](docs/screenshots/sign-in.png) · [Live tracking](docs/screenshots/tracking.png) · [Delivered menu order](docs/screenshots/menu-order.png).

## Deployment and limitations

Production Compose separates the API and worker, runs committed migrations before startup, and fronts both the React app and SSE with Nginx. Set private database, Redis, JWT and webhook credentials in an ignored `.env.production` based on [the production template](.env.production.example). Enable evaluator flags only on an isolated assessment instance.

```sh
docker compose --env-file .env.production -f compose.production.yml config --quiet
docker compose --env-file .env.production -f compose.production.yml up -d --build --wait
```

Public HTTPS, DNS and uptime monitoring still require verification. Payments and refunds are mock records. ETA is a straight-line estimate. Prisma CLI advisories and external LLM evidence boundaries are recorded in the [known limitations](docs/KNOWN_LIMITATIONS.md). The author's earlier manual provider success has no retained response trace.

- [Architecture](ARCHITECTURE.md) and [technical walkthrough](docs/WALKTHROUGH_GUIDE.md)
- [Release findings](docs/FINAL_RELEASE.md), [test report](docs/TEST_REPORT.md) and [submission checklist](docs/SUBMISSION_CHECKLIST.md)
- [Operations runbook](docs/OPERATIONS_RUNBOOK.md) and [migration procedure](docs/PRODUCT_UPGRADE.md#release-and-rollback)
- [AI usage log](AI_USAGE_LOG.md) and [grounded support design](docs/architecture.md#customer-support-and-delay-evidence)
