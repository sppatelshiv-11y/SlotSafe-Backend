# SlotSafe reliability and integrations update

Targets the Gemini update previously deployed (commit 79d90c9 or identical source). Existing database collections and booking statuses are preserved; adds optional fields/indexes and new collections. Back up source and data. This is a portfolio demonstration, not real home-service dispatch or a production payment system.

## Install locally

Extract the accompanying update ZIP and execute Install-Update.ps1 from the existing SlotSafe repository. The installer validates old and new source hashes, preserves .env, .git, existing README and Docker configuration, and backs up files. It does not start Docker or deploy. If source differs, stop and merge changes instead of overwriting.

    docker compose up --build -d --wait
    docker compose --profile test run --build --rm test
    node scripts/evaluate-retrieval.js

Run the full Docker tests before deployment. Provider keys are not necessary for tests: mocked HTTPS responses are used in integration tests. Use the non-production test database. New provider capability flags default OFF when keys are absent. Existing customers and workers can continue demo booking without OTP/payments.

## Optional email OTP and transactional email (Resend)

Create a Resend account and verify a sending domain you control. Use a send-only API key if possible, configure a sender permitted by Resend, and consult provider quotas/costs. Never send keys, OTPs, or full Atlas URLs in chat or Git.

Set in local private .env or Render Environment:
- RESEND_API_KEY (secret)
- EMAIL_FROM (address on your verified domain, e.g. SlotSafe <hello@yourdomain.example>)
- EMAIL_NOTIFICATIONS=true only if you want the maintenance job to send booking updates to verified customer emails; default is demo log only. A Resend idempotency key is derived from the outbox event ID, but this is still an at-least-once design. Delivery, bounces and long retry windows need additional operational review.
- Only use addresses you own during tests. Account email is immutable in this feature. The OTP is random, hashed with a keyed HMAC, nonce-bound, valid for ten minutes, never returned by the frontend API. Each challenge has at most five attempts and persistent per-account and per-destination one-minute cooldown.

Provider documentation: https://resend.com/docs/api-reference/emails/send-email

## Optional SMS OTP (Twilio Verify)

Create a Twilio Verify Service and API key/secret. Ensure your account can send verification SMS to your destination; trial accounts, India regulatory limitations, sender configuration, provider costs and restrictions may apply. This is not assumed to be free.

Set privately:
- TWILIO_API_KEY
- TWILIO_API_SECRET
- TWILIO_VERIFY_SERVICE_SID (VA...)

The user explicitly consents to share selected contact details, sends the code, and enters the received six digits. Twilio checks the exact verification SID; only approved matching destination accepted. Do not bypass verification for demo data. No actual identity or background check is performed. Phone duplication remains a manual review signal, not proof of fraud. A worker changing their own phone via OTP must verify the new phone before it replaces the saved number.

Only after both providers work, optionally set REQUIRE_WORKER_VERIFICATION=true to require email and phone verification for new manual worker approvals. Existing approved workers are not retroactively disabled. Trusted admin provisioning remains backward compatible. This does not require OTP for login or block customer bookings. Contact verification is not two-factor authentication.

Provider docs: https://www.twilio.com/docs/verify/api and https://www.twilio.com/docs/verify/api/verification-check

## Razorpay TEST checkout only

Set RAZORPAY_KEY_ID (must start with rzp_test_) and RAZORPAY_KEY_SECRET privately. Live keys are refused. Do not enter real card details, do not configure live payment, and use only Razorpay test credentials/test methods.

Existing reservation and confirmation flow remains unchanged. After confirmation, a customer can optionally create a test order. The backend uses the immutable booking amount, checks ownership, prevents parallel duplicate order creation, verifies callback signature with server order ID and secret, then verifies captured status, amount, currency, order ID and refund state from provider. Refresh checks provider status after missed callback. A verified test transaction can download a demo receipt. A cancellation after test order/payment flags the record for review; there is no real refund or settlement. A timed-out/failed order creation is deliberately not retried blindly: inspect the admin operations summary and Razorpay TEST dashboard before manually reconciling the record. This update does not implement live payments, automatic refund, webhook delivery, GST invoice or transaction-level reconciliation. No card data is stored by SlotSafe.

Provider docs: https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps

## Maintenance and notifications

Local Docker Compose already runs a BullMQ worker. Expiry and outbox jobs now report MongoDB heartbeat timestamps. Admin operations shows recent/missing heartbeats, overdue holds/pending outbox, test payment review records and audit entries. Counters are operational indicators, not a monitoring SLA. Old actions are not backfilled.

Render free web service: set INLINE_MAINTENANCE=true in web service Environment, then redeploy if a dedicated background worker is not running. Web process runs bounded cleanup/notification batches every five seconds while awake. Do not enable both unnecessarily. Free instances can sleep; neither inline maintenance nor email delivery is guaranteed while asleep. Reservation correctness still uses transactional on-demand expiry checks. An always-on environment requires persistent worker and monitoring/alerting. After deploy check Operations for recent heartbeats.

## Demo walkthrough

1. Login as worker (approved or pending) or customer. Open Contact verification, consent and verify with real test contact(s) only if configured.
2. Admin reviews worker application. Optional requirement enforced server-side. Audit records worker/service review and catalog edits from update onwards.
3. Worker edits experience/bio, publishes availability, closes unused future slot without cancelling an existing reservation. Summary reports completed booking value, not actual earnings.
4. Customer chooses city/technician, reserves and confirms. If configured, optionally pay using test checkout, refresh capture state, download receipt.
5. Complete appointment through assigned worker after its start, then customer submits one public rating/review. Do not include personal information in reviews.
6. Admin checks operations and audit. No fake verification, payment, rating or heartbeat is displayed when absent.

## Tests and further work

- Run Docker test profile (existing 71 tests plus added tests; count depends on checkout).
- Offline retrieval evaluation: node scripts/evaluate-retrieval.js reports top-1/top-3 retrieval hit rate, not LLM accuracy or production metrics.
- Optional local load test if k6 installed: k6 run scripts/catalog-load.k6.mjs. Only reads LOCAL catalog (10 VUs, 30 seconds); for contention use original benchmark. Do not load-test shared/public systems without authorization.
- Provider API calls are mocked in tests. Validate actual deliverability, SMS, checkout/CSP and capture with your own keys before claiming successful external integrations.
- Remaining work: real identity checks, production moderation/complaints, full calendar/leave workflows, reminders, webhook reconciliation/refund workflow, observability stack and alerts, always-on deployment, real-user testing.
