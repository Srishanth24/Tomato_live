# Tomato Live architecture

See [implementation notes](docs/architecture.md), [verification](docs/TEST_REPORT.md) and [operations](docs/OPERATIONS_RUNBOOK.md).

## System topology

```mermaid
flowchart LR
    Browser[React browser client] --> Edge[HTTPS edge on deployment host]
    Edge --> Nginx[Nginx serves React and proxies API]
    Nginx --> API[Express API]
    API --> DB[(PostgreSQL via Prisma)]
    API --> Redis[(Redis GEO, rate limits, Pub/Sub and BullMQ)]
    Redis --> Worker[Independent BullMQ dispatch worker]
    Worker --> DB
    Worker --> Redis
    API -. optional tool calling .-> Provider[Configured model provider]
```

The local Compose endpoint binds to loopback HTTP. The HTTPS edge is an operating requirement for a hosted deployment. It has not been provisioned or verified publicly. The Vite development server is separate and never required by the production image.

## Data model

```mermaid
erDiagram
    USER ||--o| RESTAURANT : owns
    USER ||--o| RIDER : owns
    USER ||--o{ ORDER : places
    USER ||--o{ ORDER_STATUS_HISTORY : records
    RESTAURANT ||--o{ ORDER : fulfills
    RIDER |o--o{ ORDER : assigned
    RIDER ||--o{ DISPATCH_OFFER : receives
    ORDER ||--o{ DISPATCH_OFFER : generates
    ORDER ||--o{ DISPATCH_OUTBOX : records
    ORDER ||--o{ ORDER_STATUS_HISTORY : transitions
    ORDER ||--o{ PAYMENT : records

    USER {
        string id PK
        string email UK
        string name
        string passwordHash
        Role role
    }
    RESTAURANT {
        string id PK
        string userId FK, UK
        string name
        float latitude
        float longitude
    }
    RIDER {
        string id PK
        string userId FK, UK
        int capacity
        boolean isAvailable
    }
    ORDER {
        string id PK
        string customerId FK
        string restaurantId FK
        string riderId FK "nullable"
        decimal total
        float deliveryLatitude "nullable"
        float deliveryLongitude "nullable"
        OrderStatus status
        PaymentStatus paymentStatus
        string idempotencyKey
    }
    DISPATCH_OFFER {
        string id PK
        string orderId FK
        string riderId FK
        DispatchOfferStatus status
        datetime expiresAt
        datetime respondedAt "nullable"
    }
    DISPATCH_OUTBOX {
        string id PK
        string orderId FK
        string dispatchKey UK
        string eventType
        datetime publishedAt "nullable"
    }
    ORDER_STATUS_HISTORY {
        string id PK
        string orderId FK
        string changedBy FK
        OrderStatus previousStatus
        OrderStatus newStatus
        datetime createdAt
    }
    PAYMENT {
        string id PK
        string orderId FK
        string providerEventId UK
        decimal amount
        PaymentStatus status
    }
```

The diagram omits routine timestamps. The Prisma schema uniquely constrains the pairs `(customerId, idempotencyKey)` and `(orderId, riderId)`. Money uses decimal storage. Redis owns temporary coordinates and presence, while PostgreSQL owns fulfillment, availability, capacity, offers and payment records.

## Order state machine

```mermaid
stateDiagram-v2
    [*] --> PLACED
    PLACED --> ACCEPTED: Owning restaurant and payment succeeded
    ACCEPTED --> READY: Owning restaurant and atomic outbox insert
    READY --> PICKED_UP: Owning restaurant and rider assigned
    PICKED_UP --> DELIVERED: Owning restaurant and rider assigned
    PLACED --> CANCELLED: Customer or owning restaurant
    ACCEPTED --> CANCELLED: Owning restaurant
    READY --> CANCELLED: Owning restaurant
    CANCELLED --> [*]
    DELIVERED --> [*]
```

The payment webhook updates the payment state independently. Late payment on a cancelled order is recorded for review and no refund operation is performed.

## Dispatch sequence

```mermaid
sequenceDiagram
    participant R as Restaurant
    participant A as API
    participant P as PostgreSQL
    participant Q as BullMQ and Redis
    participant W as Worker
    participant D as Rider
    R->>A: Set order READY
    A->>P: Update status and insert history and outbox in one transaction
    A->>Q: Attempt publish using stable outbox job ID
    W->>P: Reconcile unpublished outbox and unassigned READY orders
    Q->>W: Dispatch job
    W->>Q: GEO candidates and last-seen values
    W->>P: Lock order then rider and reserve capacity with pending offer
    W->>Q: Schedule expiry check
    D->>A: List own offers then accept or reject
    A->>P: Lock order then rider and recheck expiry for acceptance
    alt Acceptance still eligible
        A->>P: Atomically assign order and mark offer accepted
        A->>Q: Publish assignment notification
    else Rejected or expired
        A->>P: Close offer and record next attempt in outbox
    end
```

Offer lists never include expired tickets. Acceptance rechecks the 30-second deadline after obtaining both locks. Expiration locks the same order and updates only a still-pending offer whose deadline has elapsed. Rejection and expiry advance the search without reoffering the same order to the same rider.

## Webhook sequence

```mermaid
sequenceDiagram
    participant P as Payment sender
    participant A as Express webhook
    participant D as PostgreSQL
    P->>A: Raw JSON and X-Signature timestamp plus digest
    A->>A: Check 300-second skew and HMAC-SHA256 against exact bytes
    alt Invalid signature or timestamp
        A-->>P: 401
    else Authenticated event
        A->>D: Check stable event ID, order, amount and payment state
        alt New valid success
            A->>D: Store payment and update payment status atomically
            A-->>P: 200 processed
        else Same event identity
            A-->>P: 200 duplicate
        else Conflicting event identity or amount
            A-->>P: 409
        end
    end
```

Unrecognized event types are ignored unless they conflict with an existing processed event ID. Replay identity compares event ID, type, order and amount. Unused provider metadata is outside payment identity.

## Live tracking

```mermaid
flowchart LR
    Ping[Rider ping] --> Location[Atomic GEO and last-seen update]
    Location --> PubSub[Order-scoped Redis channel]
    Change[Committed status or assignment] --> PubSub
    Client[Customer with JWT] --> Gate[Verify role, ownership and connection limits]
    Gate --> Snapshot[Authoritative order snapshot]
    PubSub --> Subscriber[Shared subscriber per API process]
    Subscriber --> Verify[Re-read order and verify active rider]
    Verify --> Writer[Bounded SSE writer]
    Snapshot --> Writer
    Writer --> Client
```

Coordinates and ETA are removed on terminal orders. Delayed location events are suppressed, and order status comes from the database rather than a queued notification. App processes share one Redis subscriber each. The stream rechecks ownership and closes on verified JWT expiry. Heartbeats arrive every 25 seconds. Slow clients are bounded by queue bytes, frame count and a drain timeout. Pub/Sub is transient, so reconnect fetches a current snapshot.

## AI support

```mermaid
flowchart LR
    Q[Authenticated customer question] --> App[Owned-order context]
    App --> Model[Optional model tool selection]
    Model --> Tools[Validate tool and owned order ID]
    Tools --> Facts[Order, payment, location, ETA and delay evidence]
    Facts --> Model
    Model --> Choice[Validate the selected fact fields]
    Choice --> Render[Server renders verified facts]
    App -. no key or invalid provider result .-> Fallback[Deterministic owned-data renderer]
```

The model receives returned tool facts and selects fields. Its prose does not become customer-facing facts. Location and ETA may be missing. Delay classification uses timestamps, dispatch state and rider evidence, with `UNKNOWN` when evidence is insufficient.

## Concurrency, recovery and growth

- **Orders and payment.** Database uniqueness scopes order retries to a customer and binds a provider payment ID. Changed creation input returns 409. Serializable status and payment transactions retry bounded P2034 conflicts with jitter. Order state, status history and READY outbox commit together.
- **Capacity.** Dispatch uses READ COMMITTED with explicit order-then-rider row locks. The rider lock serializes allocation for different orders. Pending unexpired tickets reserve capacity during offer creation. Acceptance checks active READY/PICKED_UP assignments again and requires the order to be READY and unassigned. Delivery and cancellation remove the assignment from the active count.
- **Availability.** PostgreSQL is authoritative. Redis clears the GEO member and last-seen key atomically when marking a rider unavailable. A later ping can restore a Redis observation but does not change the rider's database availability. PostgreSQL and Redis have no shared transaction.
- **Recovery.** Outbox publication, expiry scans and bounded repair of unassigned READY orders recover work after queue or process loss. Stable job identities and database predicates tolerate repeated delivery. API and worker have bounded graceful shutdown. PostgreSQL and Redis use persistent volumes.
- **Trade-offs.** PostgreSQL row locks protect allocation across workers without distributed Redis locks. BullMQ moves rider search outside the HTTP request at the cost of eventual dispatch. Redis GEO narrows candidate lookup without adding PostGIS. Pub/Sub keeps tracking simple with snapshot recovery. Scaling requires database pool budgets, queue and lag monitoring, measured SSE capacity and worker reconciliation tuning.
- **Limits.** ETA is straight-line rather than route-aware. Redis and PostgreSQL snapshots can race across services, and Redis data is transient. Session limits are per API process. No public cloud, HTTPS certificate, full host-failover or external-provider success is verified as part of local testing. One Compose host remains a single failure domain.
