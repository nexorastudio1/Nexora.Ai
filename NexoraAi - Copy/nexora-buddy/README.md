# Nexora AI

A responsive AI workspace with secure accounts, streaming chat, private account data, image and document analysis, browser voice, plugins, and profile settings. Chat is proxied through the backend to Gemini, OpenAI, and Groq providers.

## Project structure

- `backend/` — Express API for authenticated chat, temporary uploads, and isolated Python execution.
- `frontend/` — React, TypeScript, Vite, and Tailwind application.
- `supabase/schema.sql` — private profile, workspace, and profile-photo storage policies.
- `supabase/migrations/` — account roles, RLS-protected audit/search tables, and admin functions.
- `supabase/bootstrap_admin.sql.example` — manual first-admin assignment for the SQL Editor.
- `frontend/src/auth/` — Supabase email/password, Google OAuth, verification, and recovery flows.
- `frontend/src/workspace/` — account-scoped conversation, memory, settings, and plugin persistence.

## Supabase setup

1. Create a Supabase project. For a new project run `supabase/schema.sql`, then each SQL file in `supabase/migrations/` in order. On an existing Nexora project, apply the new migration only.
2. In **Authentication → Providers**, enable Email and turn on **Confirm email**. The app blocks unverified sessions and the backend checks verification on every protected API request.
3. Enable Google in **Authentication → Providers → Google**. Create a Google OAuth web client in Google Cloud, then add its Client ID and Client Secret in Supabase. Set the Google redirect URI to the callback shown by Supabase.
4. In **Authentication → URL Configuration**, set the Site URL to `http://localhost:5173` and allow `http://localhost:5173` as a redirect URL. Add the production frontend URL before deployment.
5. For email delivery to arbitrary addresses, configure a trusted SMTP sender in Supabase **Authentication → SMTP Settings**. Supabase's built-in email service is limited to project team addresses and low test volume.
6. Copy `frontend/.env.example` to `frontend/.env` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the Supabase project API settings. Copy `backend/.env.example` to `backend/.env` and set the same `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` values there. Never use a Supabase service-role key in the frontend or this API.

Google OAuth requires a Google Cloud **OAuth Client ID and Client Secret**; enter them in Supabase's Google provider settings. Email verification/reset delivery requires Supabase's Auth email service; configure SMTP host, port, username, password, sender address, and sender name there for production delivery. No OAuth or SMTP secrets belong in the frontend environment.

The browser uses Supabase's public publishable key with row-level security. The backend verifies each session with Supabase Auth before chat, uploads, or code execution. The backend must have `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (or legacy `SUPABASE_ANON_KEY`) set. If setup is incomplete, Nexora shows a configuration screen and protected backend endpoints fail closed.

## Admin dashboard and audit data

After the migration is applied, create and verify the account that should be the first administrator. Replace the email in `supabase/bootstrap_admin.sql.example` and run it manually in the Supabase SQL Editor as the project owner. The application has no role-assignment endpoint; authenticated users cannot insert or update `user_roles`, and profile updates cannot change roles.

The `/admin` page first calls `GET /api/admin/me`. The backend validates the Supabase access token and checks `user_roles` through the caller's JWT before any admin data route runs. Every admin route repeats that check, and the database RPCs independently verify the admin role. Account and audit queries run with the administrator's JWT under RLS; no service-role key is needed or accepted by the frontend. Admins can search by username/email/display name, inspect account creation and last-login dates, view search/activity records, and suspend or restore non-admin accounts. Admins cannot suspend themselves or another admin from the dashboard.

Search history records are created after a grounded web search succeeds, not for ordinary chat messages. Users can view and delete only their own records. Activity entries include account creation, login/logout, profile changes, chat requests, web searches, uploads, and administrator account-status changes; they do not contain chat message text or uploaded file contents. The database reads login timestamps from Supabase Auth's `last_sign_in_at` field and records login activity from its auth-user update trigger.

Apply the migration before using `/admin`. Without it, the backend returns an explicit setup error and does not load admin data. RLS controls profiles, search history, activity, user roles, and active workspaces. The admin UI is not an authorization boundary; the backend and SQL policies are.

## Run locally

Requirements: Node.js 18 or newer, a Supabase project, and an AI provider key. Create a Gemini key through [Google AI Studio](https://aistudio.google.com/apikey), an OpenAI key through the [OpenAI API platform](https://platform.openai.com/api-keys), or a Groq key through [GroqCloud](https://console.groq.com/keys).

1. Install backend dependencies in `backend/` and copy `.env.example` to `.env`.
2. Add Supabase URL/public key and one or more AI provider keys to `backend/.env`.
3. Install frontend dependencies in `frontend/`, copy `.env.example` to `.env`, and add the Supabase URL/public key.
4. In separate terminals run `npm run dev` from `backend/` and `npm run dev` from `frontend/`.
5. Open `http://localhost:5173`.

The browser uses `VITE_API_URL=http://localhost:3001` by default. Set it to the deployed API URL when hosting separately. Set backend `ALLOWED_ORIGIN` to the frontend origin.

## Features

- **Accounts:** email/password registration and sign-in, Google OAuth, email verification with resend cooldown, password reset, session persistence, account switching, and logout.
- **Private data:** chats, memories, settings, plugin switches, and profile names are saved per user in Supabase Postgres under row-level security. Private profile photos use the `profile-photos` bucket and per-user Storage policies. Existing browser-local chats are not uploaded automatically; the Settings page offers a deliberate import into the signed-in account.
- **Chat:** streaming responses from Gemini, OpenAI-compatible chat completions, and Groq. Provider errors, rate limits, and timeouts use configured-provider fallback for regular messages.
- **Live information:** queries about current events, latest versions/releases, prices, news, weather, and similar changing facts use Gemini Google Search grounding. The assistant labels grounded answers and returns clickable source links. Live search requires Gemini and uses the provider's quota/billing; if Gemini is unavailable, the request returns an error instead of claiming current facts without a search.
- **AI models:** defaults are configurable with `GEMINI_MODEL`, `OPENAI_MODEL`, and `GROQ_MODEL`. Defaults in the sample config are `gemini-4-hydrogen`, `gpt-6.2-sol`, and `qwen/qwen3.8-27b`. Gemini uses the Interactions API for streaming and grounded search.
- **Uploads:** attach or drag up to five images, PDFs, or text/source files into chat. Each file can be up to 25 MB, with a 50 MB combined limit per message. Uploads have progress feedback and temporary backend storage; old chat messages keep metadata but not image bytes.
- **Code:** generated code blocks have syntax highlighting, copy, and download actions. Python blocks can run through the Docker sandbox; HTML/CSS/JavaScript have a sandboxed browser preview.
- **Plugins:** enable/disable Image understanding, Document analysis, and Saved memory. The registry remains expandable for future integrations.
- **Voice:** microphone input and speech playback use browser Web Speech APIs. Voice choices come from the actual browser/device voice list, can be previewed, and are saved per user.
- **Appearance/profile:** Dark, soft Light, and System themes; font size, accent color, personalization, verified email, profile photo, display name, account switching, and optional convenience passcode.

## Environment variables

Frontend (`frontend/.env`):

- `VITE_API_URL` — backend URL.
- `VITE_SUPABASE_URL` — Supabase project URL.
- `VITE_SUPABASE_PUBLISHABLE_KEY` — Supabase public publishable key (safe for browser use with RLS).
- `VITE_AUTH_REDIRECT_URL` — optional sign-in/verification/reset return URL; also allow it in Supabase Auth URL Configuration.

Backend (`backend/.env`):

- `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` — validate bearer sessions; the legacy `SUPABASE_ANON_KEY` can be used instead.
- `GEMINI_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY` — provider keys; configure one or more.
- `AI_PROVIDER_ORDER` — initial fallback order for regular chat.
- `GEMINI_MODEL`, `OPENAI_MODEL`, `GROQ_MODEL` — provider model IDs.
- `ALLOWED_ORIGIN`, `PORT`, request-rate limits, upload limits, and Python sandbox options — see `.env.example`.

## API and limits

- `GET /api/health` — public backend status and upload limits; it never returns API keys.
- `POST /api/uploads` and `DELETE /api/uploads/:uploadId` — require a verified account session; uploaded files are owned by that account.
- `POST /api/chat` and `POST /api/chat/stream` — require a verified account session; current-information queries are routed to Gemini Google Search grounding.
- `POST /api/code/execute` — requires a verified account session; Python runs in an isolated Docker container.
- `GET /api/search-history` and `DELETE /api/search-history/:id` — return or delete only the signed-in user's search records.
- `/api/admin/*` — every route requires a verified Supabase session and an explicit `user_roles.role = 'admin'` row; includes account search/stats, per-account history/activity, and suspend/restore.
- Chat requests default to 20 per minute, uploads to 30 per minute, and code runs to 10 per minute. Binary files are limited to 25 MB each and 50 MB per chat message. Text attachments are limited to 240 KB.
- Temporary uploaded bytes stay in backend memory for 30 minutes or until a backend restart. They are sent to the selected AI provider for analysis and are not saved to chat history.

## Security and storage

- Provider secrets and Google OAuth/SMTP credentials stay in backend or Supabase provider settings. Do not commit `.env` files or put provider secrets in frontend code.
- Supabase verifies account passwords and manages confirmation/reset tokens; Nexora does not store plaintext passwords or custom verification codes.
- Postgres row-level security restricts profile and workspace rows to `auth.uid()`. Private Storage policies restrict profile photos to the user's own folder. The API validates Supabase access tokens and email confirmation before serving protected endpoints.
- Profile photos accept JPEG, PNG, or WebP up to 5 MB. The Storage bucket is private and the UI uses short-lived signed URLs.
- Set `TRUST_PROXY=1` only behind a trusted reverse proxy. Ensure the proxy permits at least 25 MB requests for `/api/uploads`.

## Tests and provider setup limits

Run `npm test` in `backend/` and `npm run build` in `frontend/`. These exercise backend request/streaming paths, auth enforcement, file ownership, search grounding/citations, and compile the responsive UI. Real Google OAuth, email delivery, avatar storage, and live AI-provider billing/quota require the Supabase/Google/SMTP/provider credentials and settings above; those must be verified against the configured project.
