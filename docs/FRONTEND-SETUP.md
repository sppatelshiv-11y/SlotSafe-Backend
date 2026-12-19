# SlotSafe website update

This update adds a React/Vite user interface to your existing Express API. It does not replace the database, credentials, benchmark results, Git history, README, or Compose configuration. The same-origin frontend uses the real API; no payment is processed.

## Apply the update

1. Extract the update ZIP into a separate temporary folder.
2. In the existing SlotSafe repository terminal, execute the supplied Install-Update.ps1 with PowerShell. The installer checks package.json and the Git repository, copies only the included update files, and refuses to overwrite conflicting local changes.
3. With Docker Desktop running, run:

```powershell
docker compose up --build -d --wait
docker compose --profile test run --build --rm test
```

4. Open http://localhost:5000/. Open http://localhost:5000/docs for Swagger.
5. After confirming tests, inspect git status and commit the update, then push to GitHub. Render's Docker build now compiles and serves React at the existing public URL. Confirm its deployment succeeds before using the link on a résumé.

## Manual verification

- Sign in as the existing private local admin demo account (admin@slotsafe.test); use your local demo password, not the cloud password. Publish or edit services.
- Sign out. Use Get started → Service provider to create an independent worker application. Check Pending, sign in as admin to approve, then sign back in as worker (or refresh status). See [worker onboarding](WORKER-ONBOARDING.md).
- Publish future one-hour appointments (UTC-aligned starts are at :30 IST). Repeat daily if needed.
- Sign out. Register a new customer account, choose a service and time, and reserve. My bookings shows the held reservation and countdown. Confirm before it expires.
- Reschedule to a second available time for the same worker and service, then cancel. The released time becomes available to another customer. To verify contention, sign in with two different customers in separate browser profiles and request the same time; one can reserve it, the other receives a conflict.
- Worker appointments show assigned bookings; complete a confirmed appointment once it starts. Admin can inspect all bookings and manage services.
- If slots vanish as their dates pass, publish more using the worker account. A customer account cannot publish slots.
- Run the existing load benchmark separately only in your local test environment. Compare the actual results rather than promising a production SLA.

## Important limitations

- The front end works with the established backend credentials; it never includes database URLs or JWT secrets.
- Login tokens expire after one hour and are kept in sessionStorage, with server-side role and ownership checks remaining authoritative.
- The hosted free service may sleep while inactive; the standalone background worker is not deployed automatically with this update. Expired holds are still safely reclaimed on subsequent reservation attempts. An expired badge can precede database cleanup.
- Confirmation is a demo booking operation: no real payment, dispatch, email, SMS or real-world service fulfillment.
- Initial frontend production build, Express static-serving checks, backend unit tests and mock database authorization/enrichment checks passed in the authoring environment. Full Docker integration and browser interaction with your database need to be verified on your machine before pushing to Render.
