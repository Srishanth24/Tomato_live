# Operations runbook

## HTTPS and availability through January 31, 2027

The submission has no verified public endpoint. The local stack binds Nginx to `127.0.0.1:8080` by default. On a host you control, assign DNS to that host, configure your existing HTTPS proxy with a trusted certificate and forward to the loopback port. Open only 80/443 at the firewall for public traffic. Leave API, PostgreSQL and Redis unpublished. For the public evaluation host, use a separate synthetic database and the documented assessment flags. Keep those flags disabled in ordinary production.

At the external TLS proxy, set the upstream to `http://127.0.0.1:8080`, use HTTP/1.1, disable response buffering and compression for `/api/orders/*/track`, and use a read timeout of at least 60 seconds. Overwrite inbound forwarded headers at the external edge and append from trusted hops only. In `TRUST_PROXY`, include only the known proxy hop IPs for the actual topology. Verify the forwarded client address from a real external client before enabling the actor hook or relying on IP rate limits.

Validate certificate issuance and automatic renewal on the chosen host. Check HTTPS for `/`, a React deep link, `/docs/` and `/health/ready`. On the isolated assessment host, verify the exact actor, order, payment, offer and SSE contracts with synthetic records. Keep secrets in the ignored production environment or secret manager. Never log bearer tokens.

Start with `docker compose --env-file .env.production -f compose.production.yml up -d --build --wait`. API, worker, Nginx, Redis and PostgreSQL have health checks, persistent data services have named volumes, and restart policies recover process exits. Compose health status alone does not restart an unhealthy process. The migration job must finish successfully before starting API or worker.

Configure an independent uptime probe for the HTTPS root and `/health/ready` every minute, notify the owner after three consecutive failures, and retain outage history until the end of January 31, 2027. Add certificate-expiry alerts and monitor host disk, Redis memory, request latency, queue lag and worker reconciliation health. Review the dashboard and backup age daily during assessment. Run a synthetic delivery manually after configuration changes rather than continuously provisioning accounts.

On an alert, check Compose status and bounded logs for `proxy api worker postgres redis migrate`. Identify dependency failures before restarting services. Restart only the affected service and recheck readiness and a synthetic workflow. Preserve both data volumes. Use the restore drill below if PostgreSQL data is unavailable. Record the outage and recovery in your monitoring system. A single Compose host is a single point of failure, so continuous availability through the deadline requires an active host, monitoring and an operator.

Use an isolated stack for drills. The command below creates a unique Compose project with random temporary credentials, applies migrations, interrupts only its services, tests backup/restore and removes only its own volumes.

```powershell
node scripts/verify-operations.js
```

## Backups

In a real deployment, schedule encrypted off-host backups with restricted access and retention appropriate to recovery objectives. The following commands create a logical archive inside the PostgreSQL container and copy it to the operator's current directory. Replace the example filename with a dated private backup path. Treat archives as confidential.

```powershell
docker compose --env-file .env.production -f compose.production.yml exec -T postgres pg_dump -U tomato -d tomato_live -Fc -f /tmp/tomato-backup.dump
docker compose --env-file .env.production -f compose.production.yml cp postgres:/tmp/tomato-backup.dump ./tomato-backup.dump
Get-FileHash ./tomato-backup.dump -Algorithm SHA256
```

Adjust the database/user names if configured differently. Do not commit backups. PostgreSQL logical dumps do not back up Redis or PostgreSQL roles. Redis AOF and its volume improve restart durability, while PostgreSQL reconciliation repairs missing dispatch intent in Redis. A restore also needs private deployment configuration and role credentials supplied separately.

## Restore verification

Restore to a separate database first. Verify application migrations, counts, foreign keys, representative orders/payment history and assignment invariants before any traffic cutover. The disposable verification script executes pg_dump, createdb and pg_restore with --exit-on-error and compares order counts. Its current fixture contains one paid assigned order. This is a smoke restore, not a full recovery-time benchmark.

For a production recovery, stop writes, preserve the existing volume, restore to a new database and point an isolated API at it. Do not drop or overwrite the current database during a rehearsal. Redis keys must use a separate namespace. Reintroduce traffic only after readiness and workflow checks.

## Rollback and migration failure

Record the deployed image digest and backup before migrations. A failed migration blocks API/worker startup in Compose. Inspect the migration logs and schema before deciding whether to fix forward or restore. Never edit an applied migration or mark it applied without verifying its effects.

Rollback the application image only if the database schema is backward-compatible. Keep the previous image available and use an explicit image digest in the release configuration. Destructive schema rollback requires a separately approved recovery plan. No destructive migration rollback has been executed in this remediation.

## Monitoring and limits

GET /metrics requires a configured METRICS_TOKEN and matching bearer header. It reports process CPU/memory, request status counts and latency buckets, active requests and SSE activity. Tracking counters include snapshot reads, publishes, queued deliveries, coalescing, disconnects and dropped events. Set `DB_QUERY_METRICS=true` to count Prisma statements in the API process. The metrics omit query payloads and reset with the process. Store a time series externally and alert on sustained memory growth, 5xx, backlog, failed jobs, repair cycles and retry frequency.

The worker writes a 30-second health record after reconciliation makes progress. Its container health check verifies that record. An unhealthy container does not automatically restart solely because of its health status under Compose. Alert or use an orchestrator when automatic remediation is required.

Set DATABASE_POOL_SIZE per process and budget the sum of all API and worker pools plus migration/monitoring connections below PostgreSQL max_connections. A URL connection_limit overrides the default pool size of ten.

Production Compose bounds application, database, Redis and proxy memory/CPU and rotates Docker logs at 10 MiB with three files per container. Redis uses no eviction configuration that could silently remove queue data. Monitor disk, AOF and memory. Leave operating-system headroom when sizing the host.

The API trusts only configured proxies. Terminate HTTPS at the actual ingress and test forwarded headers there. SSE buffers are bounded and slow clients are disconnected. Clients should reconnect to obtain a fresh snapshot because Redis Pub/Sub has no replay log.
