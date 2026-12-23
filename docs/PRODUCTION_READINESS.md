# Production readiness review

## Remediation update

API and worker pool budgets, bounded completed/failed job retention, stable READY repair jobs, shared SSE subscriptions and resource limits are implemented. HTTP Redis commands have bounded readiness/command timeouts and disabled offline queuing. Location writes reject obsolete delayed updates using a Redis-side clock check. Operators must synchronize host clocks.

Production Compose now supplies CPU/memory limits, rotated logs and a worker health check. GET /metrics is disabled until METRICS_TOKEN is configured and then requires its bearer token. Structured request failures include correlation IDs. See OPERATIONS_RUNBOOK.md for monitoring, private backups and rollback boundaries.

The disposable production drill passed Redis/PostgreSQL interruption, lost queue state, worker restart, active SSE shutdown, data persistence after restart and a separate-database backup restoration. A discovered Nginx DNS-cache recovery defect was corrected using Docker's resolver with a five-second validity interval.

Prisma 6.19.3 remains the latest published 6.x release checked during remediation. Build/migration CLI dependencies still report four High package entries. A runtime artifact check confirms those known packages were removed. No general OS/container CVE scan, real TLS ingress, full RTO/rollback exercise or live deployment has been verified.

Assessment Ready is a local verdict. Production release still requires resolving or explicitly accepting the remaining deployment/tooling/documentation gaps.

A fresh limited secret scan checked project candidate files against common secret patterns and the actual configured JWT/provider values without printing those values. It found no matches. Environment files, dependencies and backup archives remain ignored. This does not certify every possible credential format or unrelated files in the parent repository.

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
