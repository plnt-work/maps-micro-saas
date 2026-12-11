# plnt-cloud

Multi-tenant micro-agent platform built on top of [plnt](http://www.plnt.work/).

plnt is the personal-runtime substrate — sandbox ladder, two-tool RLM,
`allowed_roots` filesystem scoping, per-run blackboard audit. **plnt-cloud
adds the tenant axis:** per-tenant memory (Memori), per-tenant credentials,
per-tenant audit partitioning, plus Temporal-managed long-running sessions
and a web/WhatsApp/Google-Chat channel layer.

## Layout

```
tenancy/      TenantContext + per-tenant factory (Memori, Blackboard, Orchestrator)
memory/       Memori adapter (per-tenant SQLite/Postgres) + preload hook
workflows/    Temporal: ConversationWorkflow per session, run_microagent Activity
channels/     Inbound channels: web WebSocket (slice 1); Baileys/WhatsApp (slice 3)
microagents/  Skill bundles (skill.toml + prompt.md) shared across tenants
surface/      FastAPI app — tenant-scoped routes
tests/        End-to-end tests using Temporal's in-process WorkflowEnvironment
```

## Slice 1 — what works today

End-to-end: a user message lands on the WebSocket `/v1/ws/{tenant_id}/{session_id}`,
gets routed to `ConversationWorkflow`, classified by the `classify_intent`
micro-agent, dispatched to `resolve_business` + `check_availability`, and the
slot suggestions stream back over the same socket.

```bash
# 1. Install
pip install -e ../plnt
pip install -e .[dev]

# 2. Bring up Temporal + Postgres
docker compose up -d

# 3. Run the worker (in a second terminal)
python -m workflows.worker

# 4. Run the surface (in a third terminal)
uvicorn surface.app:app --reload --port 8080

# 5. Smoke test
wscat -c ws://localhost:8080/v1/ws/demo/sess1
> find me an appointment at Joe's Pizza tomorrow at 7pm
```

## Who can do what

- **Customers** open a business's page at its own link, `https://<site>/<its-name>`,
  and book or ask there. No sign in is needed to look.
- **Owners** sign in with Google at `/onboard`, claim their business and run it
  from `/console`. A claim does not reach customers until an operator approves it.
- **Operators** are the Google accounts listed in `PLNT_CLOUD_OPERATORS`. They
  approve claims at `/operator` and can open every business.
- With none of `PLNT_CLOUD_OPERATORS`, `PLNT_CLOUD_ADMIN_TOKEN` or
  `PLNT_CLOUD_DEV_OPEN=1` set, the admin routes admit nobody. `PLNT_CLOUD_DEV_OPEN=1`
  is for a developer's own machine only: it lets anyone on that machine act as
  an operator.

## Putting it on a server

One server is enough to start. It needs Docker, and a domain whose DNS points at it.

```bash
# 1. The two repositories side by side
git clone <plnt> && git clone <plnt-cloud> && cd plnt-cloud

# 2. Settings. Every line is explained in the example file.
cp .env.production.example .env.production && $EDITOR .env.production

# 3. Build and start. Caddy gets the HTTPS certificate by itself.
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

Then, once:

- In Google Cloud, add `https://<SITE_DOMAIN>/v1/onboard/google/callback` to the
  OAuth client's redirect addresses, and publish the consent screen (in Testing
  mode only the accounts you list can sign in).
- Restrict the Maps key (`VITE_GOOGLE_MAPS_KEY`) to `https://<SITE_DOMAIN>/*`.
- Sign in at `https://<SITE_DOMAIN>/onboard` with an operator account, then open
  `/operator`.

What is kept, and where:

- Every business's data is in the `data` volume (`PLNT_CLOUD_HOME`). The `backup`
  service writes a copy of it to `./backups/plnt-<date>.tar.gz` once a day and
  keeps the newest 14. Copy that folder off the server.
- To restore: stop the stack, unpack an archive into the `data` volume, start it.

Its limits, so they are not a surprise later: it runs as one copy of the API on
one server (sign in state, rate limits and each business's files are local to
it). That carries a few hundred businesses. Past that, the files move to a
database and the rate limits to a shared store.

## Design notes

See `/Users/dev16/.claude/plans/harmonic-mapping-peacock.md` for the full
architecture decision record.
