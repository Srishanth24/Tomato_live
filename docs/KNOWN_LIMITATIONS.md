# Remaining limitations after approved remediation

The latest assessment revision integrates the frontend in production Nginx and documents external TLS, monitoring and recovery through January 31, 2027. An actual public URL, certificate, external alerts and measured uptime are pending. The new GitHub workflow has only been prepared locally. Admin identities can sign in, but no management endpoints or role bypass are implemented.

- External LLM service success is unverified. The configured provider returned HTTP 429 credit_balance_exhausted. Local protocol tests cover tool invocation, ownership, grounded payment facts and fallback.
- Four High package entries remain in the Prisma CLI build/migration dependency tree. The latest published compatible 6.x release checked was 6.19.3. Known affected packages are absent from the tested runtime image. A general OS/container CVE scan has not been performed.
- OpenAPI has improved order, health, pagination and error contracts, but exhaustive schemas for every complex response and automated full contract comparison remain incomplete.
- Basic protected process metrics and worker reconciliation health exist. External alerts, a complete worker/Redis resource time series, stalled-job event accounting and continuous backlog collection remain incomplete.
- The backup/restore drill restored a small isolated fixture. It does not establish production recovery-time objectives. Destructive schema rollback has not been tested.
- Redis and PostgreSQL have no distributed atomic transaction. Rider freshness is read from Redis and its age is checked again after the PostgreSQL capacity lock. PostgreSQL remains authoritative for availability, assignment and capacity.
- Already accepted Redis commands generally cannot be cancelled. The location-write Lua deadline prevents obsolete delayed coordinates from being stored. Other in-flight operations rely on idempotency and database authority.
- Redis Pub/Sub has no durable replay. Reconnecting SSE clients receive a new snapshot. Slow clients are disconnected after configured bounds. User/order connection limits apply per API process.
- Delivered and cancelled orders retain historical rider identity but no longer expose live rider coordinates through details or tracking snapshots.
- ETA is an estimate using straight-line distance and configured speed. CUSTOMER_UNAVAILABLE has no persisted evidence and returns UNKNOWN.
- Late payment on a cancelled order is recorded as successful payment with the order still cancelled and a manual-review response. No refund operation or automated refund/review queue exists.
- Queue retention eviction is triggered by BullMQ job completion/failure activity, not a precise wall-clock deletion deadline. The READY repair scan is bounded to 100 rows per pass and may take several passes for large backlogs.
- The full per-endpoint negative-case cross-product and hard-kill interleavings for every active database transaction remain unverified.
- Local performance workloads share host hardware. Header latency is measured separately from response-body completion, and SSE chunk count is not event count.
- Public TLS, production ingress and live cloud deployment remain unverified.
- The submission check scanned Git candidates and all three commits available in local refs and reflogs for configured private values and common key formats. Credential formats outside those checks remain possible.

See FINAL_AUDIT.md for per-finding status and the other reports for actual evidence. No complete production-readiness claim follows from local test success.
