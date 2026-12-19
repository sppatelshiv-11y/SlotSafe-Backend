# SlotSafe: service management, risk review and AI assistant

This update preserves the existing booking engine, accounts, .env, Git history and database.
It adds a ServiceRequest collection and new optional worker fields/indexes. The old worker
approval status is preserved. No automatic data deletion or migration is required.

## Local setup

After installing the update ZIP from your current SlotSafe folder:

```powershell
docker compose up --build -d --wait
docker compose --profile test run --build --rm test
```

Open http://localhost:5000. Sign in as a customer and choose AI assistant.
Without a key, it is a clearly labeled local keyword search, not a live LLM.

## Enable Gemini (recommended for eligible free-tier demo accounts)

Create a key at https://aistudio.google.com/apikey. Check the account/project's quota
and free-tier eligibility. Do not enable billing if you only want no-cost testing.
Current free-tier descriptions: https://ai.google.dev/gemini-api/docs/pricing.
Compatibility documentation: https://ai.google.dev/gemini-api/docs/openai.

Open your existing private .env in VS Code and add or update these lines:

```dotenv
AI_PROVIDER=gemini
GEMINI_API_KEY=YOUR_PRIVATE_GEMINI_API_KEY
GEMINI_CHAT_MODEL=gemini-3.1-flash-lite
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
```

Do not share the API key or commit .env. Gemini's free-tier inputs and outputs may
be reviewed and used to improve Google AI; never enter personal, confidential,
customer or worker information. The consent checkbox is required and the app refuses
external Gemini requests when its basic email/phone-like-number detector matches,
but that is NOT full PII detection. Use synthetic demo questions only. Keep real
customer information out of prompts and catalog descriptions.

```powershell
docker compose up --build -d --wait
docker compose --profile test run --build --rm test
```

Sign in as a customer at http://localhost:5000 and open AI assistant.
Check the consent box and test a synthetic question, e.g. "Can I reschedule a booking?"
Then try a catalog search for future appointments. Confirm that the response indicates
AI rather than Local policy search, and Semantic RAG rather than Keyword retrieval.
Actual slot recommendations require future availability published by an approved worker.
The provider configuration badge only confirms a key is present, not that it works.
Model access and quotas can change; verify your own Gemini account. On quota/auth/model
failure no paid OpenAI fallback happens; local keyword responses are clearly labeled.

## Optional OpenAI provider

To return to OpenAI use AI_PROVIDER=openai, AI_API_KEY, AI_CHAT_MODEL
(default gpt-4.1-mini), AI_EMBEDDING_MODEL (default text-embedding-3-small).
OpenAI billing is separate. API keys are isolated by provider, never automatically
reused. Only configure the provider you intend to use.

## AI architecture

- LLM: server-side provider-selected Chat Completions (OpenAI or Gemini compatible API), with optional explicit user consent.
- RAG: six versioned policy chunks, document and query embeddings, cosine similarity,
  top three chunks inserted as retrieval context; sources shown in UI.
  Small corpus uses in-process vector caching, not a vector database.
  Embedding failure falls back to keyword retrieval and is labeled as such.
- Tool calling: allowlisted read-only service search and real MongoDB slot search.
  Zod validates arguments. Max 6 tool executions, 4 completion rounds, bounded result
  counts and API timeouts. Candidate slot search is capped and may omit some slots.
- Booking: only returned database slot cards offer the Hold action; an explicit customer
  confirmation triggers the original idempotent booking API. Customer then confirms in My
  bookings. The model cannot write or change bookings, privileges, or worker approvals.
- Data: the system sends consented user conversation, policy text and relevant public catalog
  data to the selected external AI provider; simple masking is best-effort, not full PII detection. Do not enter private
  data in chat. No manual user history storage is added. The LLM can still make mistakes.
- Security: customer role check, bounded input/history, IP limit and shared Redis spend
  rate limit. The limits are not a monetary cap or a full abuse prevention system.

## Worker self-service

Worker registration optionally accepts an international phone (unverified). Admin queue
shows rule-based review priority and concrete reasons (missing phone, unverified contact,
a small hard-coded disposable-domain list, duplicate phone). This is not ML or fraud
detection; it cannot tell whether the account is genuine. Every application still requires
an administrator's decision. No OTP or automatic approval/blocking is implemented.

Approved worker can edit name/city, request additional existing catalog services, and remove
an assigned service (at least one must remain). Admin publishes new catalog categories
and reviews extra-service requests. Removal closes future availability while preserving
all existing confirmed/held bookings. A worker can republish a closed unused slot of the
same service if that service is assigned again. Transactions protect the worker update and
slot closure against simultaneous slot publication; booking claim checks closure atomically.

## Verification

The React production build and 25 local unit tests (including mocked OpenAI and Gemini transport/tool calling) passed during Gemini update creation. MongoDB/Redis integration tests must be rerun in your Docker environment. No real Gemini API request was executed during package creation. Never claim
fraud detection accuracy, real LLM/RAG live usage, or new benchmark results until tested.
