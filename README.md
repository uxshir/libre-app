# Glucose

A personal FreeStyle Libre app: a clean iPhone web app plus a small server that
reads your glucose every minute and sends alerts to **WhatsApp** and **Slack**,
so you get them even when your phone isn't next to you.

> Not a medical device. It uses the unofficial LibreLinkUp follower API, which
> Abbott can change at any time. Keep the official app's alarms on.

## How it fits together

```
Libre sensor → LibreLink app on your phone → Abbott cloud
                                                 │  (LibreLinkUp follower API, every 60 s)
                                                 ▼
                                   server/  ── alert engine ──► Slack, WhatsApp
                                      │
                                      └── serves web/ (the iPhone web app) + /api
```

- `packages/libre` – LibreLinkUp client (sign-in with regional redirect, latest reading, 12 h graph).
- `server` – polls every minute, runs the alert rules, sends messages, keeps state in a JSON file, serves the app and a small API.
- `web` – the app: Home, Log and Alerts. Add it to the iPhone home screen. Opens with sample data when there's no server behind it (`?demo`).

## Alert rules

- **Low** below / **High** above your thresholds (default 70 / 180 mg/dL).
- **Falling fast**: trend arrow says so, or dropping 2 mg/dL per minute or more.
- **No new reading** for 20 minutes (sensor or phone problem).
- **Send after it has been on for** N minutes (default 2), so short blips don't page you.
- **Repeat** every 30 minutes while it lasts. **Smart quiet** skips the repeat if glucose is already heading back to range.
- Settings are edited in the app and saved on the server.

## Set up

1. **Follower account.** In LibreLink: *Connected Apps → LibreLinkUp*, invite a second email you own. Install LibreLinkUp, sign in with that email once and accept.
2. **Slack.** Easiest: create an app at api.slack.com → *Incoming Webhooks* → add one to a channel or your own DM → copy the URL into `SLACK_WEBHOOK_URL`.

   **Add to Slack (DM from a bot, any workspace).** In the Slack app: *OAuth & Permissions* → add the redirect URL `https://<your domain>/slack/oauth/callback` and the bot scopes `chat:write` and `im:write`. *App Home* → turn on the Messages tab. *Manage Distribution* → activate public distribution so other workspaces can install it. Put `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET` (from *Basic Information*) in the server's variables. Then in the app, *Alerts → Add to Slack*: pick a workspace, tap *Allow*, and the bot sends you a message. Tokens are kept in the state file on the server, never sent to the browser.
3. **WhatsApp.** In Meta for Developers create an app with WhatsApp → note the *phone number id* and a permanent token. Create a message template (category *Utility*) named `glucose_alert` with body `Glucose alert: {{1}}` and wait for approval. Put your own number in `WHATSAPP_TO` (international, no `+`). Meta charges a small fee per template message.
4. Copy `.env.example` to `.env`, fill it in, then:

```bash
npm install
npm run dev        # http://localhost:8787
npm test
```

5. **Railway** (set up in `railway.json`): New Project → Deploy from GitHub repo → `uxshir/libre-app`. Add a **Volume** mounted at `/data` (keeps alert state and the sign-in between deploys). In *Variables*, paste the keys from `.env.example` with your values. In *Settings → Networking*, generate a domain. Keep it at one replica, so alerts aren't sent twice.

   Or host it anywhere that runs a Docker container or Node 22 all the time, with a small persistent disk mounted at `/data` (Railway, Fly.io, Render). Set the same variables there. Open the URL on your iPhone → Share → *Add to Home Screen*.

## API

All under `/api`, with `Authorization: Bearer $API_TOKEN`.

| Method | Path | |
|---|---|---|
| GET | `/api/status` | latest reading, open alerts, settings, recent events |
| GET | `/api/graph` | about 12 h of history |
| PUT | `/api/settings` | update alert settings |
| POST | `/api/ack` | acknowledge open alerts |
| POST | `/api/slack/install` | link to start Add to Slack |
| DELETE | `/api/slack/install` | disconnect a workspace (`{teamId, userId}`) |
| POST | `/api/test` | `{ "channel": "slack" \| "whatsapp" }` sends a test |
