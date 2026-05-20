# Grafana iframe embedding with JWT and Keycloak service account

Embeds a Grafana dashboard in a React app using JWT authentication via a Keycloak service account. A local reverse proxy handles token acquisition and injection — the React app requires no login flow.

## Architecture

```
React App (:4200)
  └── iframe → Reverse Proxy (:3001)
                    ├── fetches JWT from Keycloak using client_credentials
                    ├── caches token, refreshes 30s before expiry
                    └── proxies request to Grafana (:3000)
                              [header: X-JWT-Assertion: <token>]

Grafana validates JWT against Keycloak JWKS — no login required in the iframe.
```

## Prerequisites

- Docker and Docker Compose
- Node.js v18+
- Entry in `/etc/hosts`:
  ```
  127.0.0.1 env.grafana.local
  ```

---

## Setup

### 1. Clone and configure environment

```bash
git clone git@github.com:VRedondo/grafana-keycloak-jtw-auth.git
cd grafana-keycloak-jtw-auth
cp .env.example .env
```

### 2. Start Keycloak and Grafana

```bash
docker compose up -d
```

This starts:
- **Keycloak** at `http://env.grafana.local:8087` (admin / admin) — imports the `grafana` realm automatically
- **Grafana** at `http://localhost:3000` (admin / admin)

Wait ~30 seconds for Keycloak to finish importing the realm.

### 3. Get the Keycloak client secret

After the first startup, Keycloak generates a new secret for `grafana-service-account`:

1. Open `http://env.grafana.local:8087` → login as `admin`
2. Select realm **grafana**
3. Go to **Clients** → `grafana-service-account` → **Credentials** tab
4. Copy the **Client secret**, if this doesn't work **Regenerate** a new secret
5. Update `.env`:
   ```env
   KEYCLOAK_CLIENT_SECRET=<paste-secret-here>
   ```

### 4. Start the reverse proxy

```bash
npm install
npm run proxy
```

You should see:
```
[proxy] Token refreshed, valid for 300s
[proxy] listening on http://localhost:3001 → http://localhost:3000
```

### 5. Create a Grafana dashboard

1. Open `http://localhost:3000` and login as `admin` / `admin`
2. Go to **Dashboards → New → New Dashboard**
3. Click **+ Add visualization**
4. Select **-- Grafana --** as the datasource
5. Set **Scenario** to `Random Walk`
6. Click **Apply**
7. Set the dashboard auto-refresh to `5s` (top-right refresh picker)
8. Click **Save dashboard** and give it a name
9. Copy the dashboard URL from the browser — it will look like:
   ```
   http://localhost:3000/d/abc123xyz/your-dashboard-name?orgId=1&...
   ```

### 6. Update the dashboard URL in `.env`

Replace the dashboard ID and name in `REACT_APP_DASHBOARD_URL` with your values.
Note the base URL is `http://localhost:3001` (the reverse proxy), not `localhost:3000`:

```env
REACT_APP_DASHBOARD_URL=http://localhost:3001/d/abc123xyz/your-dashboard-name?orgId=1&from=now-6h&to=now&timezone=browser&refresh=5s&kiosk
```

### 7. Start the React app

In a separate terminal:

```bash
npm start
```

Open `http://localhost:4200` and navigate to **Restricted Area**.

---

## Modifying Grafana configuration

Grafana is configured via `grafana/grafana.ini`, which is mounted into the container. To apply changes:

1. Edit `grafana/grafana.ini`
2. Restart the container:
   ```bash
   docker compose restart grafana
   ```

Key settings explained:

```ini
[auth.jwt]
# Header the reverse proxy injects with the JWT
header_name = X-JWT-Assertion

# Keycloak JWKS endpoint (uses internal docker service name)
jwk_set_url = http://keycloak:8080/realms/grafana/protocol/openid-connect/certs

# Must match the issuer claim in the Keycloak JWT
expected_claims = {"iss": "http://env.grafana.local:8087/realms/grafana"}

# Auto-create Grafana users on first JWT login
auto_sign_up = true

[live]
# Allow WebSocket connections from any origin (required for cross-origin iframe embedding)
# Restrict to specific origins in production: allowed_origins = https://your-app.com
allowed_origins = *

[security]
# Required for iframe embedding
allow_embedding = true
```

---

## Keycloak client setup (manual or automation)

The `grafana-service-account` client is provisioned automatically via `keycloak/realm-export.json`. If you need to recreate it manually:

### Via Keycloak Admin Console (v17+)

1. Select your realm → **Clients → Create client**
2. Client ID: `grafana-service-account`, type: OpenID Connect
3. Enable **Client authentication** and **Service accounts roles** only
4. Save → go to **Credentials** tab → copy the secret

### Via Keycloak Admin Console (v11 — legacy UI)

1. **Clients → Create** → Client ID: `grafana-service-account`, Protocol: `openid-connect`
2. Settings tab: Access Type: `confidential`, enable **Service Accounts Enabled**, disable all other flows
3. Save → **Credentials** tab → copy the secret

> For Keycloak v11, prefix all URLs with `/auth/` (e.g. `/auth/realms/master/...`).

---

## Project structure

```
.
├── docker-compose.yml       # Keycloak + Grafana
├── grafana/
│   └── grafana.ini          # Grafana config (mounted into container)
├── keycloak/
│   └── realm-export.json    # Keycloak realm with grafana-service-account
├── proxy/
│   └── server.js            # Reverse proxy: fetches JWT and injects header
├── src/
│   └── pages/
│       ├── home.tsx          # Public page
│       └── restricted.tsx   # Grafana iframe embed
├── .env.example             # Environment variable template
└── .gitignore
```
