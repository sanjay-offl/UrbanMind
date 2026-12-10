# UrbanMind

UrbanMind is a Next.js civic-grievance triage and analysis demo. It classifies complaint text, calculates deterministic priority scores, and presents grievance, geography, trend, recommendation, and report views.

Live demo: [urbanmind-eight.vercel.app](https://urbanmind-eight.vercel.app)

## What it does

- **Grievance analysis:** Gemini can return a schema-constrained category, sector, language, translation, severity, urgency, sentiment, location, and action. The rules-based classifier is used when Gemini is unavailable.
- **Deterministic priority:** 0–100 scores are computed in application code from severity (24%), infrastructure gap (20%), urgency (16%), population (16%), complaint frequency (12%), geographic concentration (7%), and recency (5%). Priority bands are Critical (72+), High (63+), Medium (52+), and Low (below 52).
- **Grounded Assistant:** common aggregate questions are answered by deterministic code; other questions can be sent to Gemini with aggregated context, not the full grievance corpus.
- **Recommendations:** deterministic project scores and evidence can be summarized by Gemini. Output is constrained to known project IDs, with a rules-based fallback.
- **Dashboard and reports:** filters, maps, trends, and branded PDF reports are generated from application data.
- **Voice input:** browser Web Speech API transcription; audio is not sent to Gemini.

## Stack and data

- Next.js 14 App Router, React, TypeScript, Tailwind CSS, Recharts, and Leaflet.
- Google Gemini is called server-side through the Generative Language REST API (`fetch`); this project does not use `@google/generative-ai`.
- The shipped grievance corpus is `data/civic-data.json`. There is no active Postgres, Redis, or vector database connection in this app. Grievance status overrides, newly created store records, and the report catalogue are process-local in-memory state and are not durable across server restarts or serverless instances.
- The complaint intake endpoints currently return analysis results; they do not persist a newly submitted complaint into the shipped corpus.

## Local development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. To run validation:

```bash
npm test
npm run lint
npx tsc --noEmit
npm run build
```

## Environment variables

Set server variables in `.env.local` or the deployment environment. Never prefix credentials with `NEXT_PUBLIC_`.

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY`, `GOOGLE_API_KEY`, or `GOOGLE_AI_API_KEY` | Server-side Gemini access. The first configured key is used. Without a key, rules-based classification and supported direct Assistant answers remain available. |
| `GEMINI_MODEL` | Optional model override; defaults to `gemini-2.0-flash`. A model-not-found response tries `gemini-1.5-flash`. |
| `URBANMIND_SESSION_SECRET` | HMAC signing secret for sessions. The built-in fallback is for development only; set a long random secret in deployments. |
| `NEXT_PUBLIC_API_URL` | Optional API base URL for the legacy API client. |

## AI data handling

- Complaint text is redacted for Indian phone numbers, emails, identity numbers, and vehicle plates before classification or translation calls to Gemini. The response identifies the redacted text that was analyzed.
- Free-form Assistant requests can send the question and up to six prior turns to Gemini, along with scoped aggregates. Directly recognized aggregate questions are answered locally without a Gemini call. Do not include personal or confidential details in Assistant chat.
- Recommendation generation sends computed aggregates and known project details, not the full raw complaint corpus.
- The Gemini API key stays in server-side environment variables and is not included in client components.
- The classifier retains the existing application severity range (1–10) and urgency range (1–5); the final priority score uses normalized inputs. The API does not currently return severity and urgency on a 0–100 scale.

## Key routes

- Pages: `/dashboard`, `/grievances`, `/map`, `/trends`, `/agent`, `/submit`, `/reports`.
- `POST /api/agent`: permission-protected Assistant with rules-based direct answers and optional Gemini generation.
- `POST /api/intake/complaints` and `POST /api/intake/voice`: complaint-text analysis.
- `POST /api/upload`: CSV batch classification.
- `GET /api/recommendations`: scored project shortlist with optional Gemini narrative.
- `GET /api/analytics`, `GET /api/priority`, and `GET /api/grievances`: computed metrics and grievance data.
- `POST /api/reports` and `GET /api/reports/download`: report catalogue generation and PDF download.

## Security notes

Assistant requests are limited to 30 per minute, and complaint/voice analysis to 10 per minute per process. These counters do not share state across serverless instances; use a shared rate-limit store for production scale. Assistant bodies, complaint text, CSV size, and per-row complaint text are bounded. Sessions are HMAC-signed and authorization is checked server-side.

The static dataset is demo data. Before using UrbanMind for real citizen submissions, connect durable storage, review retention and consent requirements, and deploy a shared rate limiter.

## License

MIT — see [LICENSE](LICENSE).
