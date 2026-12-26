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
    USER ||--o{ REFRESH_SESSION : authenticates
    RESTAURANT ||--o{ ORDER : fulfills
    RESTAURANT ||--o{ MENU_ITEM : maintains
    MENU_ITEM ||--o{ ORDER_ITEM : snapshots_into
    ORDER ||--o{ ORDER_ITEM : includes
    RIDER |o--o{ ORDER : assigned
    RIDER ||--o{ DISPATCH_OFFER : receives
    ORDER ||--o{ DISPATCH_OFFER : generates
    ORDER ||--o{ DISPATCH_OUTBOX : records
    ORDER ||--o{ ORDER_STATUS_HISTORY : transitions
    ORDER ||--o{ PAYMENT : records
    ORDER ||--o| MOCK_REFUND : requests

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
        datetime estimatedReadyAt
        int dispatchRound
        int dispatchRoundsUsed
        datetime dispatchNextAt
        datetime dispatchExhaustedAt
    }
    MENU_ITEM {
        string id PK
        string restaurantId FK
        string name
        decimal price
        boolean isAvailable
        datetime archivedAt
    }
    ORDER_ITEM {
        string id PK
        string orderId FK
        string menuItemId FK
        int quantity
        string name
        decimal unitPrice
        decimal lineTotal
    }
    REFRESH_SESSION {
        string id PK
        string userId FK
        string tokenHash UK
        string familyId
        datetime expiresAt
        datetime rotatedAt
        datetime revokedAt
    }
    DISPATCH_OFFER {
        string id PK
        string orderId FK
        string riderId FK
        int round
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
        string eventType
        decimal amount
        PaymentStatus status
    }
    MOCK_REFUND {
        string orderId PK, FK
        decimal amount
        MockRefundStatus status
        datetime requestedAt
    }
```

The diagram omits routine timestamps. The Prisma schema uniquely constrains `(customerId, idempotencyKey)` and `(orderId, riderId, round)`. Money uses decimal storage and the checkout transaction snapshots the item name, price and quantity. Redis owns temporary coordinates and presence. PostgreSQL owns fulfillment, availability, capacity, offers and payment records.

## Order state machine

```mermaid
stateDiagram-v2
    [*] --> PLACED
    PLACED --> ACCEPTED: Owning restaurant and payment succeeded
    ACCEPTED --> READY: Owning restaurant and atomic outbox insert
    READY --> PICKED_UP: Owning restaurant or assigned rider
    PICKED_UP --> DELIVERED: Owning restaurant or assigned rider
    PLACED --> CANCELLED: Customer or owning restaurant
    ACCEPTED --> CANCELLED: Owning restaurant
    READY --> CANCELLED: Owning restaurant
    CANCELLED --> [*]
    DELIVERED --> [*]
```

The payment webhook updates payment state independently. A paid cancellation or a late successful payment on a cancelled order creates a mock refund request in the same transaction. Signed mock refund outcome events update that record. Payment and refund models represent mock-provider state.

## Product workflows

The interactive walkthrough is a separate assessment-only entry point. The server provisions one customer, one restaurant with menu items and two riders under an internal session identifier. Checkout limits the customer to its session restaurant and to one server-priced order, or two in the explicit capacity scenario. Dispatch and delay checks use the same session when selecting eligible nearby riders. The mock payment handler verifies the owned order and its session under an order-row lock and uses the shared event replay path with the stored order total. The signed evaluator webhook and standard evaluator actor response have their own routes. [Interactive demo setup](docs/DEMO_SCRIPT.md).

- **Ordering.** `catalogService` owns scoped menu mutations. `orderService.create` locks priced menu rows for the checkout transaction, rejects unavailable or foreign items, inserts snapshots and resolves idempotency races by rereading the unique customer key. A legacy total-only request requires both assessment flags. Existing orders may have an empty item list.
- **Dispatch recovery.** The order row records the current round, completed solicitation rounds, next scan deadline and exhaustion evidence. If a rider can still be tried or the fleet is temporarily at capacity before any rejection or expiry, the worker schedules another scan without spending a round. The worker's READY repair scan checks due dates and skips exhausted orders. Operator retry opens a new round under the order lock and publishes a new outbox record after commit.
- **Browser sessions.** Browser login opts into a refresh cookie. PostgreSQL stores hashes and an absolute family expiry. Reuse revokes the family in a serializable transaction. Existing access JWTs remain valid until expiration. Bearer-only login and evaluator actor tokens keep their existing contract.
- **Tracking reads.** Each API owns a bounded in-flight batch per subscribed order and shares a verified snapshot across that order's authorized streams. A location event reads Redis first, then validates ownership, assignment and the latest status in PostgreSQL. Reconnects and status or assignment events read a fresh snapshot. The process retains only pending event types and releases the subscription state on disconnect.

Routes apply authentication and role middleware. Controllers validate input and shape HTTP responses. Services own authorization of individual resources and transaction orchestration. Repositories share common lookups and capacity predicates, while the dispatch transaction retains its explicit order and rider locks. Structured logs use request IDs and route templates in the API, and order and job IDs in workers. Pino receives structured fields rather than raw customer payloads.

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

Offer lists exclude expired tickets. Acceptance rechecks the 30-second deadline after obtaining both locks. Expiration locks the same order and updates only a pending offer whose deadline has elapsed. An earlier candidate becomes eligible again in a later persisted round after the applicable cooldown.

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
        else New failure or mock refund outcome
            A->>D: Store event and apply only legal state changes
            A-->>P: 200 processed or ignored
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
    Subscriber --> Verify[Coalesce per order and verify current rider and owned state]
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
    Tools --> Facts[Order, payment, assignment, location, ETA, delay and mock refund evidence]
    Facts --> Model
    Model --> Choice[Validate the selected fact fields]
    Choice --> Render[Server renders verified facts]
    App -. no key or invalid provider result .-> Fallback[Deterministic owned-data renderer]
```

The model receives verified tool facts and selects fields and a validated tone. The server renders the final answer from fixed templates. Location and ETA may be missing. Delay classification uses timestamps, dispatch state and rider evidence, with `UNKNOWN` when evidence is insufficient.

## Concurrency, recovery and growth

- **Orders and payment.** Database uniqueness scopes order retries to a customer and binds a provider payment ID. Changed creation input returns 409. Serializable status and payment transactions retry bounded P2034 conflicts with jitter. Order state, status history and READY outbox commit together.
- **Capacity.** Dispatch uses READ COMMITTED with explicit order-then-rider row locks. The rider lock serializes allocation for different orders. Pending unexpired tickets reserve capacity during offer creation. Acceptance checks active READY/PICKED_UP assignments again and requires the order to be READY and unassigned. Delivery and cancellation remove the assignment from the active count.
- **Availability.** PostgreSQL is authoritative. Redis clears the GEO member and last-seen key atomically when marking a rider unavailable. A later ping can restore a Redis observation but does not change the rider's database availability. PostgreSQL and Redis have no shared transaction.
- **Recovery.** Outbox publication, expiry scans and bounded repair of unassigned READY orders recover work after queue or process loss. A committed delivery or cancellation can wake the due scan early when it frees a rider slot. Periodic reconciliation covers missed wakeups. Stable job identities and database predicates tolerate repeated delivery. API and worker have bounded graceful shutdown. PostgreSQL and Redis use persistent volumes.
- **Trade-offs.** PostgreSQL row locks protect allocation across workers without distributed Redis locks. BullMQ moves rider search outside the HTTP request at the cost of eventual dispatch. Redis GEO narrows candidate lookup without adding PostGIS. Pub/Sub keeps tracking simple with snapshot recovery. Scaling requires database pool budgets, queue and lag monitoring, measured SSE capacity and worker reconciliation tuning.
- **Limits.** ETA is straight-line rather than route-aware. Redis and PostgreSQL snapshots can race across services, and Redis data is transient. Session limits are per API process. No public cloud, HTTPS certificate, full host-failover or external-provider success is verified as part of local testing. One Compose host remains a single failure domain.
