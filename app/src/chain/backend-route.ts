// Some networks can't route to the server Clashy's backend runs on (seen Dec 22 on a UAE line: every port timed out while
// the same address answered from 10 other countries), which left those players with an app that could never load a price
// or sign anyone in. So the first backend call of a session probes the relay directly; if that can't connect, every
// backend call of the session goes through play.clashy.fun/x/<service>, which Vercel forwards to the same server.
// The choice is made before the first request is sent, so no request is ever sent twice.
const clean = (u: string | undefined) => (u ?? '').replace(/\/$/, '');
/** Backend base URL → its path on the play origin (the rewrites in scripts/deploy-web.sh). */
export const ROUTES: [base: string, service: string][] = ([
  [clean(process.env.EXPO_PUBLIC_CLASHY_SPONSOR), 'relay'],
  [clean(process.env.EXPO_PUBLIC_CLASHY_SOCIAL), 'social'],
  [clean(process.env.EXPO_PUBLIC_CLASHY_PHOENIX), 'phoenix'],
  [clean(process.env.EXPO_PUBLIC_CLASHY_LITE), 'lite'],
] as [string, string][]).filter(([b]) => b.startsWith('https://'));
const PLAY = 'https://play.clashy.fun';
const PROBE_MS = 4000;

/** The same URL through the play origin, or null when it isn't one of Clashy's own backend URLs. */
export function forwardedUrl(url: string, origin: string, routes = ROUTES): string | null {
  const hit = routes.find(([b]) => url === b || url.startsWith(`${b}/`) || url.startsWith(`${b}?`));
  return hit ? `${origin}/x/${hit[1]}${url.slice(hit[0].length)}` : null;
}

type Fetch = typeof fetch;
/** Wraps fetch: backend calls wait for one reachability probe, then all go the way that answered. */
export function routedFetch(direct: Fetch, origin: string, routes = ROUTES, probeMs = PROBE_MS): Fetch {
  let viaPlay: Promise<boolean> | null = null;
  const probe = async () => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), probeMs);
    // any HTTP answer, even an error status, means the server can be reached from here
    try { await direct(`${routes[0][0]}/health`, { signal: ctl.signal }); return false; } catch { return true; } finally { clearTimeout(t); }
  };
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : null;
    const other = url === null ? null : forwardedUrl(url, origin, routes);
    if (other === null) return direct(input as RequestInfo, init);
    viaPlay ??= probe();
    return direct((await viaPlay) ? other : (url as string), init);
  }) as Fetch;
}

/** The deployed web app forwards on its own origin; the phone apps and other web hosts use play.clashy.fun. */
const originHere = () => {
  if (typeof document === 'undefined' || typeof location === 'undefined') return PLAY;
  return /(^|\.)clashy\.fun$|\.vercel\.app$|^localhost$|^127\.0\.0\.1$/.test(location.hostname) ? location.origin : PLAY;
};
if (ROUTES.length && typeof globalThis.fetch === 'function') globalThis.fetch = routedFetch(globalThis.fetch.bind(globalThis), originHere());
