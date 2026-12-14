# MichaelOS Intelligence

Michael's AI engine: the prompt registry (`app/prompts`), the model providers (Gemini, Ollama), the tool-use
loop and its limits, the lookups it runs before the model (memories, the ranking, the PersonalContext, the
planner for a request to plan the user's time; `app/orchestration/intents.py`), the PersonalContext contract
and budget (`app/context`), and the output guards (figure containment, time containment, write-claim review).
Python is the single home for AI logic in MichaelOS (`CLAUDE.md` §10).

The service **holds no credentials and reads no data**. The Next.js chat route drives each turn through
`POST /v1/agent/step`; when the model asks for a tool, the step returns `execute`, Next.js runs that tool inside
the user's own authenticated request (same Zod schema, executor and domain services as before) and sends the
outcome back. Architecture and rationale: `docs/architecture/michael-intelligence.md` §B.1–B.2.

## Install

Python 3.12 or 3.13. From the repository root:

```sh
python3.13 -m venv services/intelligence/.venv
services/intelligence/.venv/bin/pip install -r services/intelligence/requirements.lock
services/intelligence/.venv/bin/pip install -e 'services/intelligence[test]' --no-deps
```

## Configure

Copy `.env.example` to `services/intelligence/.env` (git-ignored). Generate one random token of at least 32
characters and set it as `INTELLIGENCE_SERVICE_TOKEN` here **and** in the Next.js `.env.local`, together with
`INTELLIGENCE_SERVICE_URL=http://127.0.0.1:8100`. Keep `AI_PROVIDER` (and the Gemini or Ollama settings) the
same on both sides: the Next.js server tells users which provider processes their messages, and this service
refuses a turn whose expected provider differs from its own.

| Variable | Meaning |
| --- | --- |
| `INTELLIGENCE_SERVICE_TOKEN` | Shared bearer secret, ≥ 32 characters. Missing → every step is refused (503). |
| `INTELLIGENCE_ENV` | `production` refuses Ollama and Gemini's unpaid tier. Default `development`. |
| `AI_PROVIDER` | `gemini` or `ollama`. |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_DATA_TIER` | As in the Next.js config. The unpaid tier requires the user's acknowledgement on every turn. |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | Local model, development only. |
| `OLLAMA_NUM_CTX` | Context window the local model is loaded with (default 32768, 4096–131072). Ollama's own default is sized to the machine and drops the start of a longer prompt. |
| `AI_MAX_TOOL_CALLS`, `AI_MAX_ITERATIONS`, `AI_REQUEST_TIMEOUT_MS`, `AI_MAX_OUTPUT_CHARS` | Turn limits; same names, defaults and bounds as before. |
| `MICHAELOS_SHARED_DIR` | Optional; where `shared/` lives if not at the repository root (deployment). |

## Run

```sh
services/intelligence/.venv/bin/uvicorn app.main:app --app-dir services/intelligence \
  --host 127.0.0.1 --port 8100 --env-file services/intelligence/.env
```

Then start Next.js (`npm run dev`). Chat always runs through this service; if it is not running, Michael
answers 503 `AI_UNAVAILABLE`. Bind to loopback or a private network only; it has no browser-facing surface (`/docs` and `/openapi.json` are disabled).

- `GET /health` — process is up.
- `GET /ready` — token configured, tool catalog loaded, provider configuration valid (no secrets returned).
- `POST /v1/agent/step` — bearer-authenticated; the contract is `app/api/models.py`, mirrored in
  `src/lib/intelligence-protocol.ts`. A turn may carry the routing published in the admin console (a model per
  kind of message, a fallback, a time limit; `app/orchestration/routing.py`). Without one, every message uses the
  configured model.
- `GET /v1/admin/about`, `POST /v1/admin/{preview,try,evaluate}` — for the admin console only (`app/api/admin.py`,
  `app/admin/console.py`): what is running, how a message would be handled, a drafted section tried on a made-up
  message, and the evaluation cases. They read no one's data and change nothing.

The category, capture and what-if endpoints report what the model call used in an `X-Michael-Usage` response header
(names and counts only).

## Test

```sh
npm run test:intelligence          # unit, contract, provider and parity tests (part of npm run verify)
npm run test:intelligence-smoke    # end to end: needs this service, `npm run dev` and a model
```

The provider tests use a mocked HTTP transport: no network, no quota. `tests/test_golden.py` pins the
instruction text, the figure and write-claim guards, the text limits, and each prompt set's version and digest
to `tests/fixtures/golden.json` (generated from the TypeScript engine at the cut-over; owned here now). A
prompt change updates the fixture in the same commit with the reason.

```sh
npm run eval:live -- --dataset michael-v2 --baseline <label>   # score the configured model; record a baseline
cd services/intelligence && .venv/bin/python -m evals.priorities   # the ranking against its 12 principles
```

**Gemini has not been checked live.** The configured Google project has no free-tier access (403), so the
Gemini adapter is verified only against its documented wire format with a mocked transport. All end-to-end
runs so far used Ollama. Before production, run `npm run test:intelligence-smoke` with `AI_PROVIDER=gemini`
on a paid-tier project.

## Rollback

There is no runtime switch since Phase 2. To go back, revert the Phase 2 merge (it restores the TypeScript
engine and `AI_RUNTIME`). No data or schema depends on this service.
