# Konvo

**Team chat for companies that want Slack-style collaboration without handing their conversations to someone else.** Run it as a hosted multi-tenant service, or give a client their own private install. It's the same codebase either way.

> "Konvo" is a working name. The product name is a single setting (`PRODUCT_NAME` / `VITE_PRODUCT_NAME`).

**Not open source.** You're welcome to read the code here. If you're hiring, you may also clone and run it privately to evaluate my work. Any other cloning or running, and any reuse or remake of Konvo or its design, needs written permission: see [LICENSE](LICENSE).

| Direct messages (light) | Direct messages (dark) |
|---|---|
| ![DM with quoted reply and read ticks](docs/screenshots/dm-light.png) | ![DM in dark mode with reply suggestions](docs/screenshots/dm-dark.png) |

![Sign-in](docs/screenshots/login.png)
![Mobile chat list and group chat](docs/screenshots/mobile.png)

## What it does

**Quick like WhatsApp**
- A single chat list sorted by latest activity, with message previews, unread counts and an @ badge, plus filters: All, Unread, Channels, People.
- Direct messages show as bubbles, with quoted replies, read ticks, *online* / *last seen*, and *typing…* in the header.
- Swipe right to reply and long-press for actions on mobile. You can also send voice notes, react with emoji, and drag or paste files.

**Organised like Slack**
- **Workspaces** for each company, with owners, admins, members and guests, email invitations, domain auto-join and an audit log.
- **Channels:** public, private and announcement (only admins post). Messages show as dense rows with **threads** in a side panel. You can follow threads and see them in a Threads inbox.
- **@mentions** with autocomplete, `@channel` / `@here`, and a Mentions inbox.
- Pins, stars, search, a Ctrl/Cmd+K switcher, and a "New" marker at the first unread message.

**AI where it saves time** (optional; per workspace)
- **Catch up:** a short summary of what you missed in a channel or DM, with the decisions and action items first.
- **Summarise thread** from the thread panel.
- **Ask:** ask a question about your chats ("Who is handling the Acme invoice?"). It only searches chats *you* are in.
- **Suggest replies** in DMs, and **Rewrite** your draft: fix grammar, make it shorter, more formal or friendlier, or translate it to English, Tamil, Hindi, Telugu, Kannada or Malayalam.
- Every AI answer is shown as a **memo slip with numbered sources** that open the original messages, so you can check every claim.

**Sign-in that gets out of the way**
- **Code or one-tap link:** every sign-in email carries a 6-digit code *and* a link. Use either; using one cancels the other. Tap the link in another tab and the waiting tab signs in by itself.
- **Passkeys:** sign in with a fingerprint, face or screen lock, no email needed. Add them under Account and security.
- **Sign in with your phone:** a computer shows a QR code, and a phone that's already signed in approves it (the WhatsApp Web way). No camera? Type the short code instead.
- **Devices and alerts:** see every signed-in device (browser, how it signed in, address, last active), sign out any one of them, and get an email when a new device signs in.
- **Small kindnesses:** "Did you mean gmail.com?" for email typos, paste-friendly code boxes that accept SMS autofill, a one-click "Open Gmail" button, a resend countdown, and recent accounts remembered on the device.

**Everywhere:** one web build for the browser, Electron and Capacitor. Light and dark themes, keyboard navigation, and reduced-motion support.

### Design notes

The visual identity was chosen for an office chat tool, not a generic template:
- **Colours:** deep teal is the only action colour. Marigold is reserved for "this needs *you*": mentions, unread markers, @channel.
- **Fonts:** Familjen Grotesk for headings, Onest for reading, and IBM Plex Mono for timestamps and metadata. All three are self-hosted, so nothing loads from third-party CDNs.
- **AI output** never uses sparkle icons or gradients. It looks like a torn-off memo with footnotes, because what makes it trustworthy is that you can check the sources.

## Security model

This was designed in from the start, not added later. Each rule has a test in `backend/tests/`.

| Risk | How Konvo handles it |
|---|---|
| Reading another company's data | Every workspace-scoped request goes through one membership check (`workspaces/access.py`). Anything outside it returns **404**, so other tenants can't even confirm it exists. |
| Reading a channel or DM you're not in | Conversations load only through `get_conversation_for()`, which checks membership. Private channels and DMs are invisible to everyone else. |
| Live-eavesdropping over WebSocket | The **server** decides which conversation streams a socket joins. Removing someone from a channel or workspace pushes a resync that cuts them off immediately. |
| Token theft from logs | Sockets use one-time tickets that expire after 30 seconds, never the long-lived token. Tokens and login codes are stored **hashed**. |
| Brute-forcing login codes / email flooding | Codes are 6 digits, expire after 10 minutes, and burn after 5 wrong guesses. Code requests are rate-limited per email and per IP. The response is the same whether or not an account exists, so accounts can't be discovered. |
| Phishing a sign-in link or code | Email links are redeemed by `POST`, never `GET`, so mail scanners that pre-open links can't use them up or sign anyone in. Links and codes are single use and expire in 10 minutes. |
| Phishing with a QR code | "Sign in with your phone" shows the same short code on both screens and asks the person to confirm they match. Only the screen that started the request holds the secret needed to collect the session, and it can be collected once, within 3 minutes. |
| Fake sign-in pages | Passkeys are bound to your domain by the browser, so a look-alike site can't use them. We require fingerprint/PIN verification, reject a counter that goes backwards (cloned authenticator), and use each challenge once. |
| Unnoticed account takeover | New-device alerts by email, a device list with one-click sign-out, and "sign out everywhere else". |
| Dodging rate limits with a forged `X-Forwarded-For` | `NUM_PROXIES` tells Django how many proxies are in front, so only the address your own proxy appended is trusted. |
| Public file links | Uploads live outside any public URL. Every download checks membership, gets a random filename on disk, and is served with `nosniff` + a sandboxing CSP. Executables, scripts, HTML and SVG are refused, and images are checked to be real images. |
| Pulling outsiders into a channel | Member lists, DMs and mentions only accept people from the same workspace. |
| AI reading what it shouldn't | The model only receives messages the asking user could already open. "Ask" searches only their own conversations, and the same membership rule is applied inside the vector query. Workspace API keys are encrypted at rest, write-only (only the last four characters ever come back), admin-only, rate-limited, and sent only to the provider's fixed address on hosted installs. Citations the model invents are stripped before the answer reaches the user. Chat text is wrapped as data, never as instructions. Admins can switch AI off per workspace, and then no message text is sent anywhere. |
| Misconfigured production | `DEBUG` is off by default, the server refuses to start without `SECRET_KEY`, HTTPS/HSTS/secure cookies are on, and `manage.py check --deploy` passes. |

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    W[Web app<br/>React + TS]
    D[Desktop<br/>Electron shell]
    M[Mobile<br/>Capacitor]
  end
  W & D & M -- "REST /api (Bearer)" --> N[nginx]
  W & D & M -- "WebSocket /ws (one-time ticket)" --> N
  N --> B[Django 5 + DRF + Channels<br/>Daphne ASGI]
  B --> P[(PostgreSQL)]
  B <--> R[(Redis<br/>pub/sub · presence · rate limits)]
  B --> F[(Private file storage)]
  B --> E[SMTP]
```

- **Backend** (`backend/`): Django 5.2, Django REST Framework and Django Channels. The business rules live in `apps/chat/services.py`, so the API, the sockets, the tests and the AI assistant (next phase) all share them.
- **Real-time:** one socket per device, with events fanned out per conversation over Redis. It scales across many server processes.
- **Web** (`web/`): React 19, TypeScript, Vite, Tailwind 4 and Zustand. Message text is tokenized and rendered as React elements, never as HTML.

## Run it

**Quickest (no Docker):**

```bash
# Terminal 1: API on :8000 (SQLite, in-memory realtime, codes printed to the console)
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env              # DEMO_MODE=1 if you want one-click demo logins
python manage.py migrate
python manage.py seed_demo        # optional: "Northwind Labs" demo workspace
daphne -p 8000 config.asgi:application

# Terminal 2: web on :5173 (proxies /api and /ws to :8000)
cd web && npm install && npm run dev
```

**Production-shaped (Docker):** Postgres, Redis, Mailpit, the backend, and the web app behind nginx.

On Windows, `run.cmd` does everything. It uses Docker on Windows if there is one, otherwise Docker inside WSL (the `Ubuntu` distro; set `KONVO_DISTRO` for another).

```bat
run.cmd          :: build, start, seed demo data, open http://localhost:8080; press a key to stop
run.cmd stop     :: remove the containers (data is kept)
run.cmd reset    :: also delete the database, uploads and Konvo images
run.cmd status   :: or: run.cmd logs
```

The Docker stack reads its settings from a `.env` file next to `docker-compose.yml` (copy `.env.example`). It needs `POSTGRES_PASSWORD`; `run.cmd` creates the file with a random one if it's missing. Put AI keys and other options there too (`backend/.env` is only for the no-Docker setup, and Windows environment variables don't reach Docker inside WSL).

Demo mode is on, so the app listens on this computer only. Keep the window open while you use it; if you close it instead of pressing a key, the next `run.cmd` or `run.cmd stop` cleans up.

Elsewhere:

```bash
cp .env.example .env              # then set POSTGRES_PASSWORD to a long random value
DEMO_MODE=1 docker compose up --build
docker compose exec backend python manage.py seed_demo
# App: http://localhost:8080   ·   Emails: http://localhost:8025
```

### AI: your key or ours

AI works in two ways, per workspace:

- **Shared demo (free for you to run on Gemini's free tier).** Set the platform account in `backend/.env`. Each workspace gets a small daily allowance (`AI_PLATFORM_DAILY_CALLS`, `AI_PLATFORM_DAILY_EMBEDS`) so a demo can't run up a bill.
- **Bring your own key.** A workspace admin opens *People and workspace settings → AI*, picks Gemini, OpenAI or Anthropic, and pastes their own API key (the screen links to where to get one). The key is checked with the provider, stored encrypted, never shown again, and the workspace is no longer bound by the demo allowance. The customer pays the AI provider directly and pays you only for the product.

| Platform account | Settings |
|---|---|
| Google Gemini (free tier, good for demos) | `AI_PROVIDER=gemini` `AI_API_KEY=...` (optional `AI_MODEL`, `AI_EMBED_MODEL`) |
| Anthropic | `AI_PROVIDER=anthropic` `AI_API_KEY=...` (answers only; no embeddings) |
| OpenAI or any compatible API | `AI_PROVIDER=openai` `AI_API_KEY=...` `AI_MODEL=...` (optional `AI_BASE_URL`) |
| Fully on-premise (Ollama) | `AI_PROVIDER=openai` `AI_BASE_URL=http://localhost:11434/v1` `AI_MODEL=llama3.1` |

Model names change often, so `AI_MODEL` is always overridable; check your provider's current list. Set `AI_KEY_ENCRYPTION_KEY` (see `.env.example`) before storing real customer keys.

With no platform account and no workspace key, every AI control explains how to turn it on and the server never contacts an AI service.

### Semantic search for Ask

On Postgres with the pgvector extension (the Docker image includes it), Ask finds messages by **meaning as well as by words**: "what did we decide about pricing?" finds "the Pro plan will cost ₹499 per seat". Messages are embedded by a small background worker (`python manage.py embed_pending --loop`, already a service in `docker-compose.yml`), then keyword and vector results are merged. The permission rule is part of the query: only conversations the asker belongs to are searched, and edited or deleted messages stop being searchable immediately. On SQLite, or with a provider that has no embeddings, Ask quietly uses keyword search. Known limit: with millions of messages, a vector index combined with a strict per-user filter can return fewer matches than asked for (pgvector 0.8's iterative scans address this); keyword results still fill the gap.

To measure it with a real key: `python manage.py eval_retrieval --provider gemini --api-key ...` builds a throwaway workspace and reports hit rates for keyword versus hybrid search.

`DEMO_MODE=1` lets the seeded demo users (`@demo.konvo.local`) sign in with code `000000` from the login screen. Use it only for public demos.

## Tests

```bash
cd backend && python -m pytest      # 93 tests on SQLite, 106 on Postgres: sign-in, tenant isolation, files, threads, mentions, WebSocket, AI scoping, bring-your-own-key, semantic search permissions
cd backend && TEST_DATABASE_URL=postgres://user:pass@localhost:5432/konvo python -m pytest   # adds the pgvector tests
cd web && npm test                  # rich-text, mention encoding, email-typo hints, passkey encoding
```

GitHub Actions runs both suites, checks for missing migrations, and builds the web app on every push.

### Passkeys and domains

Passkeys are tied to a domain. `WEBAUTHN_RP_ID` defaults to the host of `APP_URL`, so set `APP_URL` to your real domain before anyone registers one; changing it later orphans every passkey. They work in the browser version only. The Electron and Capacitor shells sign in with email codes or "Sign in with your phone". Behind a TLS proxy plus nginx, set `NUM_PROXIES=2`.

## Desktop and mobile

- **Electron:** `desktop/main.cjs` is a hardened shell (no Node in the page, context isolation, sandbox, external links open in the browser). Install with `npm i -D electron`, then `npm start`.
- **Capacitor:** run `npx cap init` in `web/`, set `VITE_API_URL` to your API, then `npm run build && npx cap add android`. Swap `src/lib/storage.ts` for secure storage. The API already allows the `capacitor://localhost` origin.

## Roadmap

See [docs/ROADMAP.md](docs/ROADMAP.md). Next up: voice/video calls and mobile push.

## License

Copyright (c) 2026 Suswin Palaniswamy. All rights reserved. The setup steps above are for people evaluating my work for hiring and anyone else with permission to run Konvo. To ask for permission, see [LICENSE](LICENSE).
