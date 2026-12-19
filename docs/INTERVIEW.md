# Interview preparation

Answer these using the code and your own test output, not memorized buzzwords.

1. What does the system do? Explain the customer → worker → admin flow.
2. What is a race condition? Why does read-then-write cause duplicate booking?
3. Where is the serialization point? Explain the conditional slot write and transaction.
4. Why does MongoDB need a replica set? How do transactions retry?
5. Which unique compound indexes exist and what does each protect?
6. Why does idempotency key include the customer? What happens if the same key is reused for another slot?
7. Explain the booking state machine. When is a hold considered expired?
8. What if the API response is lost after a successful transaction commit?
9. Why must rescheduling be atomic? What if the destination slot is already booked?
10. Why do we cache the service catalog but not authoritative reservation decisions?
11. Explain cache hit, miss, invalidation, TTL and Redis fallback.
12. Compare queue retries and transactional outbox. Can a notification be delivered twice?
13. What does JWT authenticate? Why check the current user role in the database?
14. What is resource-level authorization? Show a test that prevents a customer reading someone else's booking.
15. How do Docker Compose and Dockerfile differ?
16. Explain unit vs integration vs concurrency vs load tests.
17. What are p50 and p95? Why must benchmark before/after conditions match?
18. Why is HTTP 409 expected for competing bookings rather than a 500 failure?
19. What would you change for multiple API instances, actual payments and real email?
20. What are the limits of the project? Explain fixed hourly slots, local single-node database, demo confirmation, simulated notifications, and unverified live scale.

## Resume template — use only after running your own tests

**SlotSafe — Concurrent Service Booking Backend** | Node.js, Express, MongoDB, Redis, Docker

- Designed role-based REST APIs for customers, workers and administrators with JWT authentication, resource-level authorization and centralized validation.
- Implemented atomic slot reservation, idempotent requests and transactional cancellation/rescheduling; verified [actual number] concurrent attempts with [actual result] against database invariants.
- Added Redis cache-aside, versioned invalidation, indexed queries and pagination; benchmarked p95 latency under documented equivalent workloads.
- Implemented automated Jest/Supertest tests, Swagger documentation, Docker Compose and CI workflow; [actual test count] tests passed locally.

Add your own repository and verified live URL (if deployed).
