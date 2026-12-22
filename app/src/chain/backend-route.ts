// Some networks can't route to the server Clashy's backend runs on, or to the MagicBlock rollup (seen Dec 22 on a UAE
// line: both addresses timed out there while they answered from 8 to 10 other countries), which left those players with an
// app that could never load a price, start a round or sign anyone in. So the first call of a session to each of the two
// probes it directly; if that can't connect, every call of the session to it goes through play.clashy.fun/x/<service>,
// which Vercel forwards to the same address. The choice is made before the first request is sent, so no request is ever
// sent twice, and "through play" is remembered for a day, so the next visit doesn't wait for the probe again.
const clean = (u: string | undefined) => (u ?? '').replace(/\/$/, '');
/** Backend base URL → its path on the play origin (the rewrites in scripts/deploy-web.sh). */
export const ROUTES: [base: string, service: string][] = ([
  [clean(process.env.EXPO_PUBLIC_CLASHY_SPONSOR), 'relay'],
  [clean(process.env.EXPO_PUBLIC_CLASHY_SOCIAL), 'social'],
  [clean(process.env.EXPO_PUBLIC_CLASHY_PHOENIX), 'phoenix'],
  [clean(process.env.EXPO_PUBLIC_CLASHY_LITE), 'lite'],
  // the rollup (JSON-RPC over HTTP; the app opens no websocket to it): every live price is read here
  [clean(process.env.EXPO_PUBLIC_CLASHY_ER), 'er'],
] as [string, string][]).filter(([b]) => b.startsWith('https://'));
const PLAY = 'https://play.clashy.fun';
const PROBE_MS = 2500;
const REMEMBER_MS = 24 * 3600_000;

/** The same URL through the play origin, or null when it isn't one of Clashy's own backend URLs. */
export function forwardedUrl(url: string, origin: string, routes = ROUTES): string | null {
  const hit = routes.find(([b]) => url === b || url.startsWith(`${b}/`) || url.startsWith(`${b}?`));
  return hit ? `${origin}/x/${hit[1]}${url.slice(hit[0].length)}` : null;
}

type Fetch = typeof fetch;
type Memory = { get(k: string): string | null; set(k: string, v: string): void };
/** The rollup is one address, Clashy's own services share another: each address is probed once. */
const groupOf = (service: string) => (service === 'er' ? 'er' : 'server');
/** Wraps fetch: calls to a probed address wait for its one reachability probe, then all go the way that answered. */
export function routedFetch(direct: Fetch, origin: string, routes = ROUTES, probeMs = PROBE_MS, memory?: Memory): Fetch {
  const viaPlay = new Map<string, Promise<boolean>>();
  const probe = async (group: string) => {
    const key = `clashy:via-play:${group}`;
    if (Number(memory?.get(key) ?? 0) > Date.now()) return true;
    const [base] = routes.find(([, s]) => groupOf(s) === group)!;
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), probeMs);
    // any HTTP answer, even an error status, means the address can be reached from here
    try {
      await (group === 'er'
        ? direct(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"getHealth"}', signal: ctl.signal })
        : direct(`${base}/health`, { signal: ctl.signal }));
      return false;
    } catch { memory?.set(key, String(Date.now() + REMEMBER_MS)); return true; } finally { clearTimeout(t); }
  };
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : null;
    const other = url === null ? null : forwardedUrl(url, origin, routes);
    if (other === null) return direct(input as RequestInfo, init);
    const group = groupOf(other.slice(origin.length + 3).split(/[/?]/)[0]!);
    let way = viaPlay.get(group);
    if (!way) viaPlay.set(group, (way = probe(group)));
    return direct((await way) ? other : (url as string), init);
  }) as Fetch;
}

/** The deployed web app forwards on its own origin; the phone apps and other web hosts use play.clashy.fun. */
const originHere = () => {
  if (typeof document === 'undefined' || typeof location === 'undefined') return PLAY;
  return /(^|\.)clashy\.fun$|\.vercel\.app$|^localhost$|^127\.0\.0\.1$/.test(location.hostname) ? location.origin : PLAY;
};
/** Web only: a phone app starts a probe per launch. Storage can be blocked, so every access is guarded. */
const browserMemory: Memory = {
  get(k) { try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { if (typeof localStorage !== 'undefined') localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};
if (ROUTES.length && typeof globalThis.fetch === 'function') globalThis.fetch = routedFetch(globalThis.fetch.bind(globalThis), originHere(), ROUTES, PROBE_MS, browserMemory);
