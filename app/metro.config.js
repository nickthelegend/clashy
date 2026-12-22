// Expo's defaults, plus one dev-only thing: `expo start --web` forwards /x/<service> to play.clashy.fun, as the deployed
// site does (scripts/deploy-web.sh), so the app works locally on a network that can't reach the backend or the rollup.
const { getDefaultConfig } = require('expo/metro-config');

const PLAY = 'https://play.clashy.fun';
const config = getDefaultConfig(__dirname);
const inner = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const next = inner ? inner(middleware, server) : middleware;
  return (req, res, done) => {
    if (!req.url.startsWith('/x/')) return next(req, res, done);
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', async () => {
      try {
        const headers = {};
        for (const k of ['content-type', 'authorization', 'x-clashy-geo']) if (req.headers[k]) headers[k] = req.headers[k];
        const r = await fetch(PLAY + req.url, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(parts) });
        res.statusCode = r.status;
        res.setHeader('content-type', r.headers.get('content-type') ?? 'application/octet-stream');
        res.end(Buffer.from(await r.arrayBuffer()));
      } catch (e) { res.statusCode = 502; res.end(JSON.stringify({ error: `play.clashy.fun is unreachable: ${e.message}` })); }
    });
  };
};
module.exports = config;
