require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const http = require('http');
const net = require('net');
const { URL } = require('url');

const KEYCLOAK_TOKEN_URL = `${process.env.KEYCLOAK_URL}/realms/${process.env.KEYCLOAK_REALM}/protocol/openid-connect/token`;
const CLIENT_ID = process.env.KEYCLOAK_CLIENT_ID;
const CLIENT_SECRET = process.env.KEYCLOAK_CLIENT_SECRET;
const GRAFANA_HOST = process.env.GRAFANA_HOST || 'localhost';
const GRAFANA_PORT = parseInt(process.env.GRAFANA_PORT || '3000', 10);
const GRAFANA_ORIGIN = `http://${GRAFANA_HOST}:${GRAFANA_PORT}`;
const PROXY_PORT = parseInt(process.env.PROXY_PORT || '3001', 10);
const JWT_HEADER = 'X-JWT-Assertion';
const REFRESH_BUFFER_SECONDS = 30;

let tokenCache = { token: null, expiresAt: 0 };

async function fetchToken() {
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
  });

  const res = await fetch(KEYCLOAK_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) throw new Error(`Keycloak returned ${res.status}`);

  const data = await res.json();
  tokenCache.token = data.access_token;
  tokenCache.expiresAt = Date.now() + (data.expires_in - REFRESH_BUFFER_SECONDS) * 1000;
  console.log(`[proxy] Token refreshed, valid for ${data.expires_in}s`);
}

async function getToken() {
  if (!tokenCache.token || Date.now() >= tokenCache.expiresAt) {
    await fetchToken();
  }
  return tokenCache.token;
}

const server = http.createServer(async (req, res) => {
  try {
    const token = await getToken();
    const target = new URL(req.url, GRAFANA_ORIGIN);

    const headers = { ...req.headers, host: target.host, [JWT_HEADER]: token };
    delete headers['content-length'];

    const proxyReq = http.request(
      {
        hostname: GRAFANA_HOST,
        port: GRAFANA_PORT,
        path: target.pathname + target.search,
        method: req.method,
        headers,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('error', (err) => {
      console.error('[proxy] upstream error:', err.message);
      res.writeHead(502).end('Bad Gateway');
    });

    req.pipe(proxyReq);
  } catch (err) {
    console.error('[proxy] error:', err.message);
    res.writeHead(500).end('Internal Server Error');
  }
});

// Forward WebSocket upgrades to Grafana via raw TCP tunnel
server.on('upgrade', async (req, clientSocket, head) => {
  try {
    const token = await getToken();

    const grafanaSocket = net.connect(GRAFANA_PORT, GRAFANA_HOST, () => {
      const headers = {
        ...req.headers,
        host: `${GRAFANA_HOST}:${GRAFANA_PORT}`,
        [JWT_HEADER]: token,
      };

      const headerLines = Object.entries(headers)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\r\n');

      grafanaSocket.write(`GET ${req.url} HTTP/1.1\r\n${headerLines}\r\n\r\n`);

      if (head && head.length) grafanaSocket.write(head);

      grafanaSocket.pipe(clientSocket);
      clientSocket.pipe(grafanaSocket);
    });

    grafanaSocket.on('error', (err) => {
      console.error('[proxy] ws socket error:', err.message);
      clientSocket.destroy();
    });

    clientSocket.on('error', () => grafanaSocket.destroy());
  } catch (err) {
    console.error('[proxy] ws token error:', err.message);
    clientSocket.destroy();
  }
});

fetchToken()
  .then(() => server.listen(PROXY_PORT, () =>
    console.log(`[proxy] listening on http://localhost:${PROXY_PORT} → ${GRAFANA_ORIGIN}`)
  ))
  .catch((err) => {
    console.error('[proxy] failed to fetch initial token:', err.message);
    process.exit(1);
  });
