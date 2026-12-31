import http from 'node:http';
import type { AddressInfo } from 'node:net';

const SCOPE = 'https://www.googleapis.com/auth/googlehealth.nutrition.writeonly';

/** Stand-in for Google sign-in and the Google Health API. */
export async function startHealthMock() {
  const state = {
    url: '', scope: `openid email ${SCOPE}`, linked: true, mode: 'ok' as 'ok' | 'drop' | 'refuse',
    points: new Map<string, any>(), revoked: 0, refreshed: 0, authUrl: null as URL | null,
    stop: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
  let next = 1;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const u = new URL(req.url!, state.url);
      const send = (code: number, body: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (u.pathname === '/auth') {
        state.authUrl = u;
        res.writeHead(302, { Location: `${u.searchParams.get('redirect_uri')}?code=abc&state=${u.searchParams.get('state')}` });
        return res.end();
      }
      if (u.pathname === '/token') {
        const refresh = raw.includes('grant_type=refresh_token');
        if (refresh) state.refreshed++;
        return send(200, { access_token: 'at', ...(!refresh && { refresh_token: 'rt' }), expires_in: 3600, scope: state.scope });
      }
      if (u.pathname === '/revoke') { state.revoked++; return send(200, {}); }
      if (u.pathname === '/oauth2/v2/userinfo') return send(200, { email: 'dad@example.com' });
      if (u.pathname === '/v4/users/me/identity') {
        return state.linked ? send(200, {}) : send(400, { error: { code: 400, status: 'FAILED_PRECONDITION', details: [{ reason: 'ACCOUNT_NOT_LINKED' }] } });
      }
      const base = '/v4/users/me/dataTypes/nutrition-log/dataPoints';
      if (u.pathname === base && req.method === 'POST') {
        if (state.mode === 'refuse') return send(400, { error: { code: 400, message: 'Bad value' } });
        const name = `users/1/dataTypes/nutrition-log/dataPoints/${next++}`;
        state.points.set(name, JSON.parse(raw).nutritionLog);
        if (state.mode === 'drop') return void req.socket.destroy(); // saved, but the answer never arrives
        return send(200, { done: true, response: { name } });
      }
      if (u.pathname === `${base}:batchDelete`) {
        for (const n of JSON.parse(raw).names) state.points.delete(n);
        return send(200, { done: true, response: {} });
      }
      send(404, { error: { code: 404 } });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.GOOGLE_OAUTH_BASE_URL = state.url;
  process.env.GOOGLE_API_BASE_URL = state.url;
  process.env.GOOGLE_HEALTH_BASE_URL = state.url;
  process.env.GOOGLE_AUTH_BASE_URL = `${state.url}/auth`;
  process.env.GOOGLE_CLIENT_ID = 'cid';
  process.env.GOOGLE_CLIENT_SECRET = 'secret';
  return state;
}
