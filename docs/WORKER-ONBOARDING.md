# Self-service worker onboarding

## Flow

1. A visitor chooses **Service provider** in the registration form, enters name, email, a private password, city, and active service(s).
2. `POST /api/auth/register-worker` creates both the user (role: worker) and worker profile (approvalStatus: PENDING) in one MongoDB transaction.
3. The provider logs in, views their own application with `GET /api/workers/me`, and sees Pending. A pending or rejected provider cannot publish appointment slots and is omitted from the public worker directory.
4. An admin signs in and opens Worker applications. The server returns 10 applications per UI page; admins can filter pending, approved, rejected, or all.
5. `PATCH /api/admin/worker-applications/:id` changes a pending application once. A conditional update inside a transaction rejects a second review (409). The reviewer ID and timestamp are stored.
6. The approved provider refreshes their status, publishes future one-hour slots, and receives customer bookings through the existing slot-safe booking engine.

## Design decisions

- Worker and customer registrations are separate, strict schemas. No public request can assign an admin role or set an approval decision.
- The worker role identifies account type; approval status is a separate business state. Every slot publication checks current database status, even when an existing JWT is used.
- Existing worker documents without the new approval field are treated as previously approved. The trusted legacy administrator provisioning API is retained for backward compatibility but the admin UI now uses the review queue.
- Application pagination and an index on approvalStatus/createdAt/_id make the admin list bounded. This update is not a proof that the deployment can support 1,000 simultaneous registrations. Existing registration rate limiting is preserved.
- Approval is manual and final in this demo. There is no identity-document verification, automatic review, suspension workflow, payment collection, or rejected-application resubmission. Admins review application details, not verified identities.

## Validate locally

Use Docker Desktop and, from the existing SlotSafe repository, install the overlay with Install-Update.ps1.
The installer checks expected source fingerprints from the previous frontend update, preserves .env/README/benchmark files and saves backups of replaced files outside your repository.

```powershell
docker compose up --build -d --wait
docker compose --profile test run --build --rm test
```

Open http://localhost:5000, sign out of any current account, and register a fresh worker using a unique demo email. Confirm pending status. Sign into your private demo admin account, approve the application, then return to the worker account. Publish a future time slot, sign in as customer, reserve and confirm. Test a rejected applicant too. Existing admin, worker and customer accounts remain unchanged.

The frontend production build, 14 existing unit tests, and route-level tests with mocked database operations passed during package creation. The eight new MongoDB integration tests are included and must be run in Docker with the real replica set before cloud deployment.

## Interview explanation

Self-registration moves account creation away from the administrator. The approval gate separates identity/role from authorization to expose availability. The review queue uses server-side pagination; simultaneous decisions cannot both win. The atomic booking engine and existing data model remain otherwise unchanged. Use measured load-test results for scale claims, not just a stated number of users.
