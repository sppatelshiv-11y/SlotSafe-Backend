# Verification performed during project preparation

The project was exercised in the development environment against a real MongoDB 7.0.24 single-node replica set and Redis 7.4.2, with Node.js v24.24.0. No Docker daemon was available there, so Docker image builds and GitHub Actions were not executed. Compose YAML and OpenAPI parsed successfully.

- JavaScript syntax checks: 19 files.
- Jest/Supertest: 2 suites, 48 passed, 0 failed, no skipped tests in the full run.
- Integration testing included 40 concurrent distinct booking attempts, with 1 HTTP 201, 39 HTTP 409 and exactly one live booking persisted, plus 10 simultaneous identical-key attempts with one creation and nine replays.
- Local API startup, seed script, Redis cache access and BullMQ worker were smoke-tested.
- A separate HTTP benchmark issued 100 concurrent requests, yielding 1 HTTP 201, 99 HTTP 409 and no unexpected outcomes. 100 subsequent sequential catalog reads returned 200 and cache HIT. The raw observed metrics are in benchmark-example.json.
- Notification delivery was simulated with structured logs, not external messages.
- The measured example has a tiny demo dataset and a single machine. Its numbers are not a production-scale performance claim, a before/after caching comparison, or a claim about your laptop. Re-run the tests and benchmark in your environment before using any figures on a resume.
