# Deploying RoktoLagbe on Hostinger

| Part | Where | Address |
|---|---|---|
| Website (React, Vite) | Hostinger Node.js web app, root `client` | <https://roktolagbebd.com> |
| API + chat (Express, Socket.IO) | Hostinger Node.js web app, root `server` | <https://api.roktolagbebd.com> |
| Database | MongoDB Atlas | — |

Both apps deploy from the `main` branch on GitHub. Each push to `main` rebuilds them automatically.

---

## 1. MongoDB Atlas: allow the server to connect

Atlas → your project → **Network Access** → **Add IP Address**. Add the Hostinger server's IP (shown in hPanel) or allow access from anywhere (`0.0.0.0/0`). The database password still protects it.

The connection string looks like:
`mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/rokto_lagbe?retryWrites=true&w=majority`

## 2. The API app

hPanel → **Websites** → **Add website** → **Node.js web app** → connect the GitHub repository, branch `main`, domain `api.roktolagbebd.com`.

| Build setting | Value |
|---|---|
| Framework preset | Express |
| Node version | 22.x |
| Root directory | `server` |
| Package manager | npm |
| Entry file | `src/server.js` |

**Environment variables** (secrets go here only, never in git):

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `MONGO_URI` | The Atlas string from step 1 (required) |
| `JWT_SECRET` | A long random value (`openssl rand -hex 32`). Changing it logs everyone out |
| `JWT_EXPIRES_IN` | e.g. `7d` |
| `CLIENT_URL` | `https://roktolagbebd.com,https://www.roktolagbebd.com` (comma-separated, no trailing slash) |
| `GOOGLE_CLIENT_ID` | Your Google OAuth client ID |
| `EMAIL_RELAY_URL`, `EMAIL_RELAY_SECRET`, `EMAIL_FROM` | Email settings, see step 5 |
| `ANTHROPIC_API_KEY` | Optional. Leave empty to use the free offline parser and assistant |
| `PARSER_ENGINE`, `ASSISTANT_ENGINE` | `auto` |

Don't set `PORT`; Hostinger provides it. The chatbot trains itself in memory at startup, so no build step is needed.

Test: open <https://api.roktolagbebd.com/api/health>. It should show `"success":true` and `"database":"connected"`. (The bare domain answers "Route not found"; that's expected.)

## 3. The website app

Same steps, domain `roktolagbebd.com`.

| Build setting | Value |
|---|---|
| Framework preset | Vite |
| Node version | 22.x |
| Root directory | `client` |
| Build command | `npm run build` |
| Output directory | `dist` |

| Variable | Value |
|---|---|
| `VITE_API_URL` | `https://api.roktolagbebd.com` |
| `VITE_GOOGLE_CLIENT_ID` | The same Google client ID |
| `VITE_SESSION_TIMEOUT_MINUTES` | `30` |

`VITE_` values are built into the website, so **redeploy** after changing any of them.
[`client/public/.htaccess`](client/public/.htaccess) sends every page address to the app (so links like `/requests` work), redirects `www` to the bare domain and sets caching.

## 4. Google sign-in

Google Cloud Console → APIs & Services → Credentials → your OAuth client → **Authorized JavaScript origins** → add `https://roktolagbebd.com` and `https://www.roktolagbebd.com`. Without this, the Google button shows an error on the live site.

## 5. Email

Verification links and password reset by email are sent through a small Google Apps Script in a Gmail account, over HTTPS (about 100 emails/day free):

1. Sign in to the Gmail account that should send the emails, open <https://script.google.com> → **New project**, delete the sample code and paste [`server/scripts/gmail-relay.gs`](server/scripts/gmail-relay.gs).
2. **Project Settings** (gear) → **Script Properties** → **Add script property**: `RELAY_SECRET` = a long random value (`openssl rand -hex 32`).
3. **Deploy** → **New deployment** → type **Web app**, *Execute as* **Me**, *Who has access* **Anyone** → **Deploy** → authorize. Copy the **Web app URL** (ends in `/exec`).
4. API app → environment variables: `EMAIL_RELAY_URL` = that URL, `EMAIL_RELAY_SECRET` = the same random value → redeploy.

Plain SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`) also works if the relay isn't set.
Without email, everything else works, but email verification is required to become a donor.

**SMS password reset** is off in production until an SMS provider is connected (`SMS_ENABLED=true`).

## 6. After deploying

- Nothing is stored on the server itself (all data is in Atlas), so restarts and redeploys are safe.
- Request expiry and blood-stock alerts run inside the API process. Check that `uptime` in `/api/health` keeps growing; if it keeps resetting, the app is being stopped when idle.

## Troubleshooting

| Symptom | Fix |
|---|---|
| API deploy fails with "Unsafe or missing configuration" | Read the deploy log; usually `MONGO_URI` or `JWT_SECRET` is missing |
| `"database":"disconnected"` or timeouts | Atlas Network Access doesn't allow the server's IP |
| Website loads but every action fails with "Cannot reach the server" | `VITE_API_URL` is wrong, or the website wasn't redeployed after changing it |
| Browser console shows a CORS error | `CLIENT_URL` on the API doesn't exactly match the website address |
| Google button error "origin not allowed" | Add the website address to the OAuth client's Authorized JavaScript origins |
| Opening a page link directly shows a 404 | `.htaccess` is missing from the website build |
