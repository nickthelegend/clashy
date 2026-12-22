// Clashy's social server (server/src/index.ts): the mainnet waitlist and the interest forms.
const DIRECT = (import.meta.env.VITE_CLASHY_SOCIAL as string | undefined) ?? 'https://clashy-social.201-18-198-162.sslip.io'
// Some networks can't route to that server (seen Dec 22): one probe a visit, and if it can't connect every call goes
// through this site's own /x/social, which Vercel forwards to it (vercel.json). A form is never sent twice.
let way: Promise<string> | undefined
const api = () => (way ??= fetch(`${DIRECT}/health`, { signal: AbortSignal.timeout(2500) }).then(() => DIRECT, () => '/x/social'))
export const call = async (path: string, init?: RequestInit) => fetch((await api()) + path, init)

/** Sends a form. Anything that isn't the server's own answer (no network, a gateway page) reads the same in every
 *  browser: Safari and Firefox don't call it "Failed to fetch". */
export async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
  const x = r ? ((await r.json().catch(() => null)) as (T & { error?: string }) | null) : null
  if (r?.ok && x) return x
  throw new Error(x?.error ?? 'We can’t reach our server. Try again in a minute.')
}
