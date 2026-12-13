# LabTrack

Upload lab result PDFs (Clalit), see how each value changes over time, and ask questions about
your own history in plain language. LabTrack does not diagnose or give medical advice.

> Status: **stage 0 of 6**, a working skeleton. Every service runs, is health-checked, tested in CI
> and deployable; product features arrive stage by stage (see [the plan](#development-stages)).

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
- PDFs are processed in memory and never stored. Only the email address and lab values are kept.
- Each service checks the user's token itself; extraction-service also requires an internal key.

## Repository layout

| Path | What |
| --- | --- |
| `apps/web` | Web app (stage 0: static placeholder page) |
| `services/auth` | Sign-in with one-time email codes, consent, account deletion |
| `services/results` | Uploads, test catalog, results API |
| `services/ai` | Question-answering agent with read-only tools |
| `services/extraction` | PDF extraction in C# (.NET 10) |
| `infra/gateway` | Caddy config: routing, HTTPS, security headers |
| `infra/db/init` | Database roles and schemas, run once on first start |
| `infra/server` | Server bootstrap and deploy scripts |
| `infra/aws` | IAM policies for the deploy role |
| `infra/smoke-test.sh` | End-to-end check of a running stack through the gateway |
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
```

Then open http://localhost. Stop with `docker compose down` (add `-v` to wipe the database).

## Engineering conventions

- Node runs TypeScript directly (type stripping), so services have no build step.
- Logs are JSON lines with a request id that follows a request across services. Logs hold paths,
  never query strings, bodies, emails or lab values.
- `main` is protected: every change goes through a pull request with green CI.
- CI runs lint, type checks, unit tests, the .NET tests, and the full stack in Docker with the
  smoke test. Deploy runs only after CI passes on `main`.

## Development stages

Each stage ends with a checklist that must fully pass before the next one starts.

0. Working skeleton, deployed to the cloud ← **current**
1. Sign-in and privacy
2. Extraction service
3. Results and dynamic test catalog
4. Dashboard
5. AI agent
6. Hardening and submission

Setup steps for stage 0: [docs/stage-0-setup.md](docs/stage-0-setup.md).
