# LabTrack

Upload lab result PDFs (Clalit), see how each value changes over time, and ask questions about
your own history in plain language. LabTrack does not diagnose or give medical advice.

> Status: **stage 1 of 6**, sign-in and privacy. Live demo: https://dub83shppmkic.cloudfront.net
> (use "כניסה לחשבון הדגמה" for the shared demo account). Product features arrive stage by stage
> (see [the plan](#development-stages)).

## Architecture

```
Browser ──HTTPS──▶ Caddy gateway ──▶ auth-service      (Node, TypeScript)
                        │        ──▶ results-service   (Node, TypeScript) ──▶ extraction-service (C#, internal only)
                        │        ──▶ ai-service        (Node, TypeScript) ──▶ results-service
                        └─ static web app                     │
                                                              ▼
                                       PostgreSQL + pgvector (one schema and one DB user per service)

External: AWS SES (login codes), AWS Bedrock / Claude (questions, extraction fallback, test matching)
```

- One EC2 server runs everything with Docker Compose; only the gateway is exposed (80/443).
  CloudFront sits in front of it and serves the site on its own `cloudfront.net` address with an
  Amazon certificate; the gateway also keeps its own Let's Encrypt site on an sslip.io name.
- PDFs are processed in memory and never stored. Only the email address and lab values are kept.
- Each service checks the user's token itself; extraction-service also requires an internal key.

## Repository layout

| Path | What |
| --- | --- |
| `apps/web` | React + Vite web app, Hebrew, right to left |
| `services/auth` | Sign-in with one-time email codes, consent, account deletion |
| `services/results` | Uploads, test catalog, results API |
| `services/ai` | Question-answering agent with read-only tools |
| `services/extraction` | PDF extraction in C# (.NET 10) |
| `infra/gateway` | Caddy config: routing, HTTPS, security headers |
| `infra/db/init` | Database roles and schemas, run once on first start |
| `infra/server` | Server bootstrap and deploy scripts |
| `infra/aws` | One-command AWS setup (server, firewall, deploy role, email sending) |
| `infra/smoke-test.sh` | End-to-end check of a running stack through the gateway |
| `infra/e2e-auth.sh` | Full sign-in flow through the gateway (code, consent, refresh, logout, delete) |
| `docs` | Setup guide and decisions |

## Run locally

Requirements: Node 22.18+, pnpm 10, Docker Desktop, .NET 10 SDK (only to run the C# tests).

```bash
pnpm install
pnpm test                       # Node unit tests
pnpm typecheck
pnpm lint
dotnet test services/extraction/tests

cp .env.example .env
docker compose up -d --build --wait
bash infra/smoke-test.sh        # all checks should pass
bash infra/e2e-auth.sh          # sign-in end to end
```

Then open http://localhost. Locally, login codes are not emailed: they appear in
`docker compose logs auth` (`MAIL_MODE=log`). For the React dev server with hot reload, run
`pnpm --filter @labtrack/web dev` while the stack is up; it proxies `/api` to the gateway. Stop with `docker compose down` (add `-v` to wipe the database).

## Sign-in

- One-time 6-digit code by email (Amazon SES). Codes live 10 minutes, are stored only as a keyed
  hash, allow 5 attempts, and are rate limited per address (3 per 15 minutes) and per client.
- After the code: a 15-minute RS256 access token and a 30-day refresh session, both in `HttpOnly`,
  `Secure`, `SameSite=Strict` cookies. The refresh token rotates on every use. Other services verify
  the access token with the public key from `/api/auth/jwks`.
- Consent (18+ and the terms) is recorded with its version before anything else is reachable.
- Logout, logout from every device, and account deletion.
- A shared demo account, for reviewers whose address cannot receive mail while SES is in sandbox.

## Engineering conventions

- Node runs TypeScript directly (type stripping), so services have no build step.
- Logs are JSON lines with a request id that follows a request across services. Logs hold paths,
  never query strings, bodies, emails or lab values.
- `main` is protected: every change goes through a pull request with green CI.
- CI runs lint, type checks, unit tests, the .NET tests, and the full stack in Docker with the
  smoke test and the sign-in flow. When all of it passes on `main`, CI starts the Deploy workflow,
  which builds ARM images, pushes them to GHCR and rolls them out on the server through SSM.

## Development stages

Each stage ends with a checklist that must fully pass before the next one starts.

0. Working skeleton, deployed to the cloud
1. Sign-in and privacy ← **current**
2. Extraction service
3. Results and dynamic test catalog
4. Dashboard
5. AI agent
6. Hardening and submission

Setup steps for stage 0: [docs/stage-0-setup.md](docs/stage-0-setup.md).
