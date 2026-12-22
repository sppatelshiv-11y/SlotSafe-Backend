<div align="center">

# SlotSafe — Concurrent Service Booking Backend

**Reliable appointment booking under concurrent requests.**

Node.js • Express • MongoDB • Redis • BullMQ • Docker

[Swagger API demo](https://slotsafe-backend.onrender.com/docs) · [Health check](https://slotsafe-backend.onrender.com/api/ready) · [Architecture](docs/ARCHITECTURE.md)

</div>

## Performance at a glance

Previously recorded local benchmark and test results, as documented in this repository:

| Measure | Result |
|---|---:|
| Concurrent booking requests | 100 |
| Successful bookings for the same slot | 1 |
| Expected conflict responses | 99 |
| Unexpected benchmark errors | 0 |
| Automated tests passed | 48/48 |
| Redis warm-cache p95 latency | 15.46 ms → 3.49 ms (77.4% lower) |

These results describe the recorded test environment, not a production capacity guarantee. The deployed API is documented as using Render, MongoDB Atlas and managed Redis. Availability may vary because the free instance can sleep; background workers were tested locally, and demo slots need replenishment.

## Overview


A backend-focused software engineering portfolio project for booking one-hour home-service appointments. Built with Node.js, Express, MongoDB, Redis, BullMQ, Jest and Docker.

**Core problem:** When many customers attempt to reserve one technician's same time slot, exactly one logical booking should own it. The rest receive a conflict. A retry of the same logical request replays the existing booking instead of creating another.

No proprietary service or interface is copied. The demo is deliberately an API, not a clone of a marketplace.

## Quick start — Windows + VS Code

Prerequisites: Node.js 20+ (Node 22 recommended), Docker Desktop running with Linux containers, Git and VS Code. The Docker route needs no MongoDB Atlas account, no Redis account, and no paid cloud service. Docker must have enough disk and memory for images and containers.

1. Extract the ZIP. Open the **SlotSafe** folder in VS Code (the folder containing package.json and compose.yaml).
2. Open Terminal → New Terminal. Check:
   ```powershell
   node -v
   docker --version
   docker compose version
   ```
3. Generate local random secrets; this does not overwrite an existing .env:
   ```powershell
   node scripts/setup-env.js
   ```
4. Build and start the API, database replica set, Redis and maintenance worker:
   ```powershell
   docker compose up --build -d
   docker compose ps
   ```
   Wait for mongo and api to be healthy. If an error occurs, inspect `docker compose logs --tail=100` and do not delete volumes blindly.
5. Create demo accounts and future slots:
   ```powershell
   docker compose exec api npm run seed
   ```
6. Open http://localhost:5000/docs in your browser. Health: http://localhost:5000/api/health and http://localhost:5000/api/ready.

Do not publish the local unauthenticated MongoDB/Redis containers to the internet. Their ports are not exposed to the host by the Compose file.

### Demo flow through Swagger

1. Open your local `.env` and read `DEMO_PASSWORD`. **Do not share the secret or commit .env.**
2. Use POST /auth/login with email `customer@slotsafe.test` and that password. Copy the token from the JSON response.
3. Click **Authorize**, paste the token (Swagger supplies the Bearer prefix), click Authorize and close the popup.
4. GET /slots. Copy the `_id` of an item where available is true.
5. POST /bookings. Header `Idempotency-Key`: `demo-request-001` (use a unique key per new logical booking). Body: `{"slotId":"PASTE_SLOT_ID_HERE"}`.
6. A newly held slot returns HTTP 201. Copy the returned `booking.id`.
7. Repeat with the exact same key and body: HTTP 200 with the original booking. Repeat with a new key and same held slot: HTTP 409.
8. POST /bookings/{id}/confirm before the five-minute hold expires. This is **demo confirmation, not an actual payment**.
9. POST /bookings/{id}/cancel before service begins; the slot becomes available again. A new booking needs a new idempotency key.
10. Try logging in with `worker@slotsafe.test` or `admin@slotsafe.test`, using the same *local demo* password. Their permissions differ. Admin provisions workers via POST /workers, and workers publish their own slots via POST /slots.

The worker can complete a confirmed booking only after the appointment starts. For rescheduling, choose another future slot belonging to the same worker and service.

### Run tests

```powershell
docker compose --profile test run --rm test
```

The test container uses a dedicated random test database name and drops that database only. It does not delete demo bookings. A Redis namespace unique to the test run isolates cached keys. Tests cover auth, RBAC, input validation, duplicate worker slots, transaction correctness, idempotency, cancellation, expiry, concurrent requests, rescheduling and outbox retries.

For local syntax and unit tests without Docker:

```powershell
npm ci
npm run check
npm run test:unit
```

Integration tests require a running replica set and Redis. Set TEST_MONGO_URI and TEST_REDIS_URL to disposable test infrastructure, never production credentials, before `npm test`.

### Run a concurrency benchmark

```powershell
docker compose exec -e CONCURRENT_REQUESTS=100 api npm run benchmark
```

The script selects an available demo slot, logs in as the demo customer, sends 100 independent booking requests concurrently, expects one HTTP 201 and 99 HTTP 409 responses, releases the successful hold, then times a read workload. Change 100 to 1000 if your computer can sustain it. A 409 here is an expected business conflict, not a server error. The output includes status distribution, p50, p95, throughput and cache status counts.

The script reports HTTP behavior; use the database-backed concurrency test to verify persisted booking invariants. Unexpected statuses and transport errors fail the benchmark. Reports are JSON and printed to the terminal. To copy one from the container, use the exact filename printed:

```powershell
docker compose cp api:/app/benchmark-results-REPLACE_WITH_ACTUAL_SUFFIX.json .
```

For a fair caching comparison, keep the same data size, endpoint, request count, environment and warm-up. Run `docker compose exec api npm run benchmark -- --reads-only` for the cached run. Set CACHE_ENABLED=false in .env and recreate only api with `docker compose up -d --force-recreate api`; run the identical read-only benchmark. Restore CACHE_ENABLED=true and recreate api afterward. Compare observed p95 values; do not claim a speedup unless measured.

For a larger or more representative workload, increase the service catalog size and test with realistic concurrent users. This small demo is not proof of production-scale capacity.

### Stop / restart

```powershell
docker compose down
docker compose up -d
```

Volumes preserve data between normal shutdowns. `docker compose down -v` deletes MongoDB and Redis data for this project; use only if you intentionally want a fresh demo database. Running seed again creates future slots if missing; it does not reset existing account passwords.

## API overview

All routes below are prefixed by /api. Interactive documentation: /docs. Machine-readable OpenAPI: /openapi.json.

| Method and path | Who | Purpose |
|---|---|---|
| GET /health | Public | Process liveness |
| GET /ready | Public | DB connection and cache readiness |
| POST /auth/register | Public | Customer registration |
| POST /auth/login | Public | JWT login |
| GET /auth/me | Authenticated | Current profile |
| GET /services | Public | Cached catalog; paginated |
| GET /services/:id | Public | Active service details |
| POST /services | Admin | Create service |
| PATCH /services/:id | Admin | Edit or deactivate service |
| GET /workers | Public | Filter workers by city/service |
| POST /workers | Admin | Provision worker and profile |
| POST /slots | Worker | Publish fixed one-hour slot |
| GET /slots | Public | Query future slots; advisory availability |
| POST /bookings | Customer | Reserve slot; idempotency key required |
| GET /bookings | Authenticated | Paginated own/assigned/all (admin) bookings |
| GET /bookings/:id | Authorized | Booking detail |
| POST /bookings/:id/confirm | Owner | Confirm unexpired hold |
| POST /bookings/:id/cancel | Owner/assigned worker/admin | Cancel active booking before start |
| POST /bookings/:id/complete | Assigned worker | Complete started confirmed booking |
| POST /bookings/:id/reschedule | Owner | Move to another compatible slot |
| GET /admin/stats | Admin | Aggregate platform summary |

## Repository structure

```
SlotSafe/
  src/
    config.js             Environment validation
    db.js                 MongoDB replica set and transaction wrapper
    models/index.js       Schemas and indexes
    middleware/index.js   JWT, roles, input validation, errors
    services/
      auth.js             Password hashing and JWT
      bookings.js         Booking state transitions, slot ownership, idempotency
      cache.js            Redis cache-aside, versioned invalidation
      outbox.js           Transactional event dispatch and retry
    routes/index.js       REST endpoints
    app.js                Express application and Swagger
    server.js             HTTP server startup/shutdown
    worker.js             BullMQ periodic expiry and outbox dispatch
  tests/                  Jest + Supertest tests
  scripts/                Environment setup, seed, benchmark, syntax checks
  docs/                   OpenAPI and architecture notes
  .github/workflows/      CI configuration
  Dockerfile
  compose.yaml
  package.json
  package-lock.json
  .env.example
```

## Technical design decisions

- **Modular monolith:** one HTTP application with a separate queue worker, not artificial microservices.
- **MongoDB transactions:** a conditional slot update and booking creation happen in one transaction, including the event record. MongoDB needs a replica set or sharded cluster. Standalone MongoDB does not support this design.
- **Fixed one-hour slots:** unique compound index on worker + UTC start hour prevents an overlapping slot for the same worker even across services. Variable durations and travel-time scheduling are future features.
- **State machine:** HELD → CONFIRMED → COMPLETED; HELD → EXPIRED; HELD or CONFIRMED → CANCELLED before start. Rescheduling retains the original booking ID and original hold deadline (shortened if necessary). Completed appointments remain linked to their old slots.
- **Idempotency:** unique customer + key index. The same key with the original slot replays the current booking state; a different slot with the same key fails. Keys are retained indefinitely with booking history in this demo.
- **Cache:** cache-aside on services listing only. Writes advance a namespace version and old cache entries expire via TTL. Redis unavailable → database fallback. Availability is never trusted for reservation decisions, so stale cache cannot cause double bookings.
- **Outbox:** booking changes commit with a durable event. BullMQ schedules a maintenance sweep. The dispatcher leases events, retries failures with bounded backoff, and logs simulated notifications. Delivery is at-least-once; real external notification providers would need idempotent delivery using the event ID. Redis interruption delays worker processing but booking requests can reclaim expired holds directly in MongoDB.
- **Auth:** bcrypt, short-lived JWTs, role and resource-level authorization, Zod validation, Helmet, auth-route rate limiting, request IDs and structured logs. Rate limiting is per API instance; use a distributed store and appropriate reverse proxy configuration for multi-instance production.
- **Testing:** use meaningful assertions, including database invariants rather than relying on HTTP responses alone.

See docs/ARCHITECTURE.md for more details and docs/INTERVIEW.md for questions to practice.

## Development / cloud deployment

To run outside Docker, install dependencies with npm ci, set MONGO_URI to a reachable MongoDB replica set (e.g. your authenticated managed database), REDIS_URL to a reachable Redis server, and JWT_SECRET to a strong random value. Start `npm start` and `npm run worker` in separate terminals. The Compose connection hostnames mongo and redis work **only inside Compose**; do not copy them into a native Windows process.

For a live deployment, configure a Docker web service with the runtime image, a separate background worker using `npm run worker`, and managed MongoDB replica set and Redis. Set environment variables as secrets, use TLS connections, network access controls, backups, suitable trust-proxy settings, HTTPS and production logging. Provision the initial admin through a controlled one-off script (the demo seed is intentionally disabled when NODE_ENV=production). Do not expose demo passwords or local infrastructure. Hosting account, plans, credentials, public URL and production provisioning must be configured and verified by the project owner. The source archive itself does not provision cloud resources. The documented demo links above refer to the separate deployed instance.

## What is intentionally not included

A customer-facing frontend, genuine payment processing, external email/SMS delivery, worker payouts, refunds, geographic routing, variable slot duration, production multi-instance rate limiting, formal security audit, and real user traffic are outside this initial backend scope. Swagger is the interactive demo. Production readiness is not certified; it requires operational review, auth hardening and real load/security tests.

## Resume rule

Only claim what you verify and can explain. Do not paste generated metrics into your resume. Record your own test count, concurrency parameters, database invariants, benchmark environment, baseline vs optimized p95 and actual GitHub/deployment URLs. GitHub Actions workflow is included but needs your GitHub repository before it can execute. Keep the raw test reports and commit history.

