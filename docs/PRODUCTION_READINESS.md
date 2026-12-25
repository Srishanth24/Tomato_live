# Production readiness review

The final cleanup adds no schema change. The previous application revision `3eaf99d` passed [GitHub Actions run #3](https://github.com/Srishanth24/Tomato_live/actions/runs/51844805801). The [final release review](FINAL_RELEASE.md) records the subsequent local verification. Public hosting, TLS and target-host checks remain pending.

## Product upgrade release boundary

The existing production Compose topology now runs the additional catalog, dispatch round, mock payment and refresh-session migrations. Pause baseline API and worker writers during rollout and preserve both data volumes. The [migration and release steps](PRODUCT_UPGRADE.md#release-and-rollback) describe the previous-schema drill and fix-forward recovery. Set both assessment flags only on a synthetic instance. Keep the trusted-proxy, HTTPS, independent monitoring and off-host backup requirements from the [operations runbook](OPERATIONS_RUNBOOK.md).

The prior submission passed hosted GitHub Actions. The new release passed the local baseline upgrade drill, production proxy and browser walkthrough, and 11 isolated recovery checks. The ARM64 API and web targets built locally. ARM64 bcrypt and a real Prisma query passed under emulation. Public ingress and target-hardware performance remain pending. See the [current test evidence](TEST_REPORT.md#product-upgrade-verification).

## Final submission deployment

The production Compose proxy now builds and serves the React bundle, returns SPA HTML for deep links, and forwards API, Swagger, readiness, metrics and unbuffered SSE. API, worker, PostgreSQL and Redis are private Docker services. Only Nginx publishes a port, loopback by default. Local dependency ports also bind to loopback. The rendered configuration was checked for service health, restart policies, named data volumes and bindings.

The clean-copy browser verified the production sign-in page and that Demo Lab is unavailable in production. The 11-check disposable recovery harness passed on the combined stack. No host or HTTPS certificate was provisioned. The [runbook](OPERATIONS_RUNBOOK.md#https-and-availability-through-january-31-2027) explains HTTPS and ongoing monitoring through the competition deadline. Availability through January 31, 2027 is pending a public host and monitored uptime.

The final local soak delivered all 300 orders under fifteen minutes of paced creation with ten SSE clients and 103,207 requests. All 186 resource samples were collected. Peak API RSS was 217 MiB and peak PostgreSQL connections were 15. See the [performance report](PERFORMANCE_REPORT.md) for the run and its measurement boundaries.

## Remediation update

API and worker pool budgets, bounded completed/failed job retention, stable READY repair jobs, shared SSE subscriptions and resource limits are implemented. HTTP Redis commands have bounded readiness/command timeouts and disabled offline queuing. Location writes reject obsolete delayed updates using a Redis-side clock check. Operators must synchronize host clocks.

Production Compose now supplies CPU/memory limits, rotated logs and a worker health check. GET /metrics is disabled until METRICS_TOKEN is configured and then requires its bearer token. Structured request failures include correlation IDs. See OPERATIONS_RUNBOOK.md for monitoring, private backups and rollback boundaries.

The disposable production drill passed Redis/PostgreSQL interruption, lost queue state, worker restart, active SSE shutdown, data persistence after restart and a separate-database backup restoration. A discovered Nginx DNS-cache recovery defect was corrected using Docker's resolver with a five-second validity interval.

Prisma 6.19.3 remains the latest published 6.x release checked during remediation. Build/migration CLI dependencies still report four High package entries. A runtime artifact check confirms those known packages were removed. No general OS/container CVE scan, real TLS ingress, full RTO/rollback exercise or live deployment has been verified.

Assessment Ready is a local verdict. Production release still requires resolving or explicitly accepting the remaining deployment/tooling/documentation gaps.

The final submission scan checked Git candidates and all three commits available in local refs and reflogs for common secret formats and configured private values. It found no matches. Environment files, dependencies and backup archives remain ignored. See [scan scope and results](submission-secret-scan.json).

Final local verification passed two consecutive 62-test suites, all 11 disposable production recovery checks and the four requested load scenarios. The final fifteen-minute run delivered 300 orders with zero unexpected failures or assignment/capacity violations. Details and resource samples are in remediation-verification.json and PERFORMANCE_REPORT.md.

## Existing preparation

Dockerfile has build, migration and non-root runtime stages. Production Compose separates API/worker, keeps PostgreSQL/Redis ports private, persists database/AOF data, gates API startup on migrations and dependencies, and puts Nginx before the API. CORS origins and trusted proxy addresses are configurable. Prior local Compose verification passed readiness, auth, payment, worker assignment and an SSE status update through Nginx.

## Outstanding release gates

- Resolve or explicitly accept findings in FINAL_AUDIT.md, with regression evidence.
- Configure TLS and verify secure forwarded-header behavior at the real ingress.
- Disable ENABLE_EVAL_ACTORS after evaluation. When enabled it issues usable tokens without authentication.
- Use private production JWT, database, Redis and webhook secrets. The published whsec_aiopen_r2_test is only an assessment secret.
- Define CPU/memory limits, bounded log retention, pool budgets and worker progress monitoring.
- Add request correlation and operational metrics without logging credentials.
- Verify shutdown during SSE and active reconciliation.
- Capture a database backup, restore it into a separate database and verify records/invariants.
- Test migration failure on a restored copy before rollout. Prefer forward fixes. Do not edit applied migrations.
- Retain the previous image digest. Roll back application images only when schema remains compatible.
- Test container restart with persistent data and outbox/queue recovery.
- Validate resource saturation, queue retention and slow SSE behavior.

## Deployment commands

```powershell
Copy-Item .env.production.example .env.production
# Replace placeholders and set consistent URL-encoded passwords and private JWT secret.
docker compose --env-file .env.production -f compose.production.yml config --quiet
docker compose --env-file .env.production -f compose.production.yml up -d --build
docker compose --env-file .env.production -f compose.production.yml ps
curl.exe http://localhost:8080/health/ready
curl.exe http://localhost:8080/docs/openapi.json
```

For a dedicated assessment deployment only, enable actors, set SMOKE_BASE_URL and the matching PAYMENT_WEBHOOK_SECRET, then run node scripts/smoke-deployment.js. It creates data. The full suite and assessment commands are in TEST_REPORT.md.

Backup, restore, rollback and fault-injection scripts have not been supplied or tested. No live deployment or paid infrastructure was created during the audit.
