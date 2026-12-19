# Architecture and invariants

```mermaid
flowchart TD
  A[Customer / Worker / Admin] --> B[Express REST API / Swagger]
  B --> C[JWT, roles and validation]
  C --> D[Service catalog]
  C --> E[Booking engine]
  D --> R[Redis cache]
  D --> M[(MongoDB replica set)]
  E --> T[Transaction: slot claim + booking + outbox]
  T --> M
  Q[BullMQ maintenance queue] --> W[Background worker]
  Q --> R
  W --> M
  W --> L[Structured demo notification log]
```

## The critical invariant

A Slot document has exactly one activeBooking field. A unique compound index prohibits two Slot documents for the same worker and start. All mutations affecting slot ownership use a conditional update inside a transaction; the booking and event changes commit together or roll back. MongoDB write conflicts cause transaction retry rather than permitting two independent writers to proceed. The API must be the only writer of booking/slot state; arbitrary manual edits can violate invariants.

When two requests race:
1. Each sees a slot, but must claim the slot with `{ _id, activeBooking: null }`.
2. Only one transaction can write the Slot document successfully at that revision.
3. The winner inserts its HELD booking and event and commits.
4. A conflicting transaction retries on a fresh snapshot, then returns 409 if occupied.
5. A repeated logical request finds its already committed customer + idempotency key and returns 200.

The database-backed test checks that exactly one live Booking exists for the slot, not merely that one HTTP request returns 201.

## Expiration and rescheduling

A hold's deadline is the earlier of now + configured hold duration and slot start. A periodic job changes overdue HELD bookings to EXPIRED and releases their slot in the same MongoDB transaction. A booking attempt can also reclaim an expired hold inside a transaction if the worker is not running. Confirmation of an expired hold fails even when cleanup has not yet run.

Rescheduling claims the target and releases the source in one transaction. If the target is unavailable or the transaction aborts, the old booking remains intact. It is limited to the same worker and service, with the price frozen at creation.

## Failure modes and tradeoffs

| Failure | Behavior |
|---|---|
| Redis cache down | Public catalog queries fall back to MongoDB |
| Redis queue down | Maintenance delayed; overdue holds still rejected/reclaimable |
| API crashes after commit but before response | Same idempotency key returns existing booking |
| DB transaction fails | Slot/booking/outbox writes roll back together |
| Dispatcher crashes after sending | Lease expires; same event can be sent again (at-least-once) |
| Service edited during read cache fill | Versioned namespace limits stale data; TTL bounds stale cache if invalidation fails |
| Multiple API replicas | Database serialization remains central; auth rate limiter needs distributed configuration |

The API readiness endpoint reports MongoDB connection state and cache connectivity. It is not an end-to-end synthetic transaction or an uptime guarantee. Single-node replica set in local Compose permits transaction behavior, but is not highly available.

## Design constraints

Every time slot occupies a UTC-aligned one-hour interval. UTC is storage timezone; convert to local timezone in a real frontend. Reschedule cannot change service, worker or price. Confirmation is not a payment gateway. Public availability is advisory and may change immediately. Existing bookings remain valid if a service is disabled after creation. Catalog data has a bounded TTL, but never authorizes booking writes. Booking completion may happen once the appointment starts; production rules could require service completion evidence.
