# Remaining limitations after approved remediation

The release integrates the frontend in production Nginx and retains the TLS, monitoring and recovery plan through January 31, 2027. A public URL, certificate, external alerts and measured uptime are pending. GitHub Actions passed on application baseline `3eaf99d`. Later release changes have separate local evidence. [Verified baseline CI run](https://github.com/Srishanth24/Tomato_live/actions/runs/51844805801).

- The project author reports successful manual external LLM testing after an earlier automated HTTP 429 `credit_balance_exhausted`. No response or trace is available to confirm external tool calls or grounded answers to the two assessment questions. Local protocol tests cover tool invocation, ownership and fallback. [AI support test evidence](TEST_REPORT.md#ai-support-verification).
- Four High package entries remain in the Prisma CLI build/migration dependency tree. The latest published compatible 6.x release checked was 6.19.3. Known affected packages are absent from the tested runtime image. A general OS/container CVE scan has not been performed.
- OpenAPI has improved order, health, pagination and error contracts, but exhaustive schemas for every complex response and automated full contract comparison remain incomplete.
- Basic protected process metrics and worker reconciliation health exist. External alerts, a complete worker/Redis resource time series, stalled-job event accounting and continuous backlog collection remain incomplete.
- The backup/restore drill restored a small isolated fixture. It does not establish production recovery-time objectives. Destructive schema rollback has not been tested.
- Redis and PostgreSQL have no distributed atomic transaction. Rider freshness is read from Redis and its age is checked again after the PostgreSQL capacity lock. PostgreSQL remains authoritative for availability, assignment and capacity.
- Already accepted Redis commands generally cannot be cancelled. The location-write Lua deadline prevents obsolete delayed coordinates from being stored. Other in-flight operations rely on idempotency and database authority.
- Redis Pub/Sub has no durable replay. Reconnecting SSE clients receive a new snapshot. Slow clients are disconnected after configured bounds. User/order connection limits apply per API process.
- Delivered and cancelled orders retain historical rider identity but no longer expose live rider coordinates through details or tracking snapshots.
- ETA uses straight-line distance, configured speed and any recorded preparation estimate. Before assignment, the estimate omits rider travel to the restaurant. CUSTOMER_UNAVAILABLE has no persisted evidence and returns UNKNOWN.
- Checkout waits for a signed mock payment event. Refunds are simulated records, and a signed event is required to record a mock outcome. No financial processor moves money.
- The interactive assessment walkthrough records mock payment for its own synthetic orders. Guided sessions allow one order and capacity sessions allow two. Synthetic records remain until the assessment database is recycled. Production users require a separate database with this demo disabled. Map tiles require network access.
- Queue retention eviction follows BullMQ job completion or failure. The due-order repair scan is bounded and may take several passes for a large backlog.
- Logout and reuse detection revoke refresh sessions. Previously issued bearer access tokens remain valid until expiry. Ordinary `/api/auth/register` and `/api/auth/signup` both acknowledge new and existing emails with the same 202. Assessment mode retains the legacy 201/409 contract on `/api/auth/register` and must use isolated data. Equivalent bcrypt work reduces a timing signal, while database insert and conflict timing can still differ.
- Restaurant and rider onboarding is operator-approved provisioning. There is no public application queue or automated identity verification.
- The full per-endpoint negative-case cross-product and hard-kill interleavings for every active database transaction remain unverified.
- Dispatch ranks eligible riders per order by distance. Route batching and surge-aware assignment are outside the implemented feature set.
- Capacity waits do not spend the solicitation budget. A sustained shortage can leave a paid order READY. An elapsed-wait alert threshold and predictive candidate discovery remain deferred. The operator can monitor unassigned READY orders separately from exhausted solicitation rounds.
- Local performance workloads share host hardware. Header latency is measured separately from response-body completion, and SSE chunk count is not event count.
- Public TLS, production ingress and live cloud deployment remain unverified.
- The pre-push submission scan covered Git candidates and all three commits available at the time in local refs and reflogs. The subsequent staged scan also found no matches for configured private values and common key formats. Credential formats outside those checks remain possible.

See FINAL_AUDIT.md for per-finding status and the other reports for actual evidence. No complete production-readiness claim follows from local test success.
