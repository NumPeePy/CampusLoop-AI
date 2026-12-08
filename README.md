# CampusLoop AI

CampusLoop AI is a college resource-sharing application for discovering, borrowing, exchanging, donating, and lending academic resources. This repository contains the full React + Vite frontend and Express API in one Node.js service.

## Stack

- React 19, TypeScript, Vite 8, and Tailwind CSS 4.
- Express 4 API, served from the same origin as the frontend.
- Node.js built-in SQLite database (`node:sqlite`).
- Session-cookie authentication, resource listings, transactions, QR handover/return, messaging, notifications, and scheduled maintenance.
- Server-side AI assistant using OpenRouter's OpenAI-compatible Chat Completions API with `openai/gpt-oss-120b` by default.
- Optional Gemini integrations remain available for image recognition, search parsing, and listing assistance.

## AI assistant: OpenRouter + GPT-OSS 120B

The assistant calls OpenRouter from the Express server. The API key is never placed in browser code or returned to the client. Each request includes the student's recent conversation, relevant resource matches, trending items, saved resources, active transactions, trust summary, and platform rules. The assistant is instructed not to invent live inventory or transaction information.

Set these environment variables on the server:

| Variable | Value |
|---|---|
| `OPENROUTER_API_KEY` | Your secret OpenRouter API key |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` |
| `OPENROUTER_MODEL` | `openai/gpt-oss-120b` |

Only `OPENROUTER_API_KEY` is a secret. Never add it to source files, a `.env` committed to GitHub, or a `VITE_` variable. The application uses a 75-second request timeout. If OpenRouter fails, CampusLoop uses Gemini when configured; otherwise, it returns its database-grounded Campus Index fallback and a warning.

Legacy `QWEN_API_KEY`, `QWEN_BASE_URL`, and `QWEN_MODEL` settings are still accepted for backward compatibility, but new deployments should use the OpenRouter variables above.

Optional `GEMINI_API_KEY` is still used by the separate image-recognition, natural-language search parsing, and listing-autofill features. It is not required for the GPT-OSS chat assistant.

## Run locally

Requirements: Node.js 22.16.0 (see `.node-version`) and npm.

```bash
npm install --legacy-peer-deps
cp .env.example .env
```

Put your OpenRouter key in `.env` as `OPENROUTER_API_KEY=...`, then run:

```bash
npm run dev
```

Open the local URL printed in the terminal. To validate before deployment:

```bash
npm run lint
npm test
npm run build
```

## Deploy to Render (recommended for this codebase)

This project is a long-running Express server that uses Node's built-in SQLite database, serves the Vite build, and runs a background maintenance scheduler. Render's native Node web-service runtime is the intended deployment target. A serverless Vercel deployment would require additional architecture work, particularly moving SQLite to a managed database and moving scheduled work out of the web process.

1. Extract this project ZIP.
2. Create a new, empty GitHub repository.
3. Upload the contents of the extracted folder so `package.json`, `server.ts`, and `render.yaml` are at the repository root. Do not upload only the ZIP file.
4. Commit the files to the repository's `main` branch.
5. In Render, choose **New → Blueprint**, connect the repository, and select `render.yaml`.
6. When prompted, enter your OpenRouter API key for `OPENROUTER_API_KEY`. You can also add it later under the Render service's **Environment** page. Do not share the key in chat or commit it to GitHub.
7. Apply the Blueprint. It installs dependencies, runs the type-check and tests, builds the frontend, and starts the Express server.
8. After deployment, open `https://YOUR-SERVICE.onrender.com/api/health`. A healthy service returns JSON with `"status":"ok"`.
9. Sign in with a seeded demo account or create the first administrator account as appropriate for your deployment. Demo credentials are listed below.

The Blueprint sets `OPENROUTER_MODEL` to `openai/gpt-oss-120b` and the base URL to OpenRouter. Only the API key needs to be provided.

### Test the AI assistant after deployment

1. Sign in to CampusLoop.
2. Open **CampusLoop AI Assistant**.
3. Ask a question such as `Find a scientific calculator near me`.
4. A successful model response should show `Powered by OpenRouter · grounded in CampusLoop data` below the assistant reply.

If the UI says `Grounded via Campus Index`, check the Render service logs and verify `OPENROUTER_API_KEY`, `OPENROUTER_BASE_URL`, and `OPENROUTER_MODEL`. A `401` usually indicates an invalid/missing key; a `402` can indicate insufficient credits; a `429` can indicate a rate limit or provider capacity issue. These are upstream OpenRouter responses, not proof that the key should be pasted into the browser.

## Demo accounts and email verification

The demo dataset is enabled in the included Blueprint. The seeded demo password is `CampusLoop@2026`. Example accounts:

- Student: `arjun.mehta@campusloop.edu`
- Student: `priya.sharma@campusloop.edu`
- Super administrator: `admin@campusloop.edu`
- Moderator: `vikram.nair@campusloop.edu`

Use these only on the public demo, never for real student records. To deliver signup verification and password-reset codes to real email addresses, configure the app's HTTPS email relay by setting `EMAIL_WEBHOOK_URL` and, when required, `EMAIL_WEBHOOK_TOKEN`. Without an email relay, outbound emails are accepted by the development fallback but are not delivered to students.

## Important free-tier limitation

The included Render Blueprint uses the free web-service plan and stores SQLite and uploaded files under `/tmp`. That storage is ephemeral: database records and uploaded files can be cleared when the service restarts, sleeps, or redeploys. The free service may also spin down after inactivity. This setup is suitable for a demo, not a production system holding real student data. For persistent real use, attach a supported persistent disk and update the database/upload paths, or migrate to managed PostgreSQL and durable object storage.

## Scripts

```bash
npm run dev      # Express + Vite development server
npm run lint     # TypeScript type-check
npm test         # Domain, API, and AI assistant tests
npm run build    # Production frontend build
npm start        # Production Express server
```
