# Roadmap

## ✅ Phase 1: Foundation (done)
Multi-tenant workspaces, roles, invitations, domain auto-join, audit log · channels (public, private, announcement), DMs and group DMs · threads with follow and an inbox · @mentions with an inbox · reactions, pins, edit, delete, search · private file sharing · real-time over a single socket with presence and typing · passwordless sign-in with device management · 41 security-focused backend tests · Docker Compose, CI, demo seed data.

## ✅ Phase 2a: WhatsApp-style chat + AI assistant (done)
New visual system; recency chat list with previews and filters; DM bubbles with quoted replies, read ticks, last seen; swipe-to-reply; voice notes; emoji; Ctrl+K switcher. AI: catch-up, thread summary, Ask with checked citations, reply suggestions, rewrite and translate (6 Indian languages + English); provider-agnostic (Anthropic, OpenAI-compatible, local Ollama); per-workspace off switch; 11 AI tests.

## ✅ Phase 2c: Sign-in add-ons (done)
Email link beside the code, passkeys, sign in with your phone (QR), device manager, new-device alerts, typo hints and remembered accounts.

## ✅ Phase 2d: Full-screen layouts (done)
Workspaces, account, sign-in approval, Mentions, Threads, Search and Ask fill the window at every size. Short chats sit against the composer. The thread panel grows with the screen.

## ✅ Phase 2e: Bring your own key and semantic Ask (done)
Gemini provider, per-workspace encrypted API keys with daily limits, a capped shared demo account, pgvector hybrid search with a background indexer and an evaluation command.

## Phase 2b: AI assistant, deeper (next)
- Embed context windows (a message with its neighbours) instead of single messages, and re-rank results with the model.
- Turn a message into a task or reminder; daily digest of what you missed.
- Voice-note transcription, so voice notes become searchable and summarisable.
- Tie the shared-demo allowance to the plan, and show admins a log of AI requests.

## Phase 3: Product polish
- Postgres full-text search, filters (from:, in:, has:file)
- Message edit history, scheduled messages, reminders
- User avatars (upload + resize), custom status with expiry
- Channel notification preferences in the UI (the API already supports them), do-not-disturb
- Keyboard shortcuts and a quick switcher (Ctrl/Cmd+K)
- Accessibility pass (screen reader labels, focus order)

## Phase 4: Calls and mobile
- 1:1 and small-group voice/video over WebRTC, with a TURN server (coturn) for strict networks
- Capacitor app with secure token storage and push notifications (FCM/APNs); native passkeys through the platform credential manager, and a built-in QR scanner for "Sign in with your phone"
- Electron: tray icon, unread badge, native notifications, auto-update

## Phase 5: Business features
- Plans and billing (Free / Pro / Enterprise), seat limits, a payment provider
- SSO (Google, Microsoft), SAML for enterprise clients
- Admin policies: require passkeys, restrict sign-in to company email domains, session length
- Data export, retention policies, legal hold
- S3-compatible file storage and antivirus scanning
- Self-hosted installer and upgrade guide for client installs

## Before going live
- Domain + TLS (Caddy or a managed load balancer)
- Transactional email provider (Postmark, SES, Resend) with SPF/DKIM
- Backups for Postgres and files; error tracking (Sentry); uptime checks
- Terms of service and privacy policy
