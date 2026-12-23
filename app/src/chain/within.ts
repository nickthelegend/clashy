// A read with a time limit that covers the whole answer. fetch() settles when an answer starts, so a limit on fetch alone
// lets an answer that stalls halfway hang for ever, and anything that waits for it before asking again stops with it.

/** Runs `job` for at most `ms`: past that it is cancelled and this rejects, whether or not the job notices. */
export async function within<T>(ms: number, job: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const c = new AbortController();
  let t: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { t = setTimeout(() => { no(new Error(`No answer in ${ms / 1000} s.`)); c.abort(); }, ms); });
  const run = job(c.signal);
  run.catch(() => undefined); // it may fail after the limit already did
  try { return await Promise.race([run, late]); } finally { clearTimeout(t); }
}

/** Runs `read` every `ms` while anyone watches: one loop at a time, however fast watchers come and go, and a read that
 *  never answers holds it up for `limit` at most. The returned function starts watching and gives back its stop. */
export function whileWatched(read: () => Promise<void>, ms: number, limit: number) {
  let watchers = 0, turn = 0;
  const loop = async (mine: number) => {
    while (mine === turn) {
      await within(limit, read).catch(() => undefined);
      await new Promise((r) => setTimeout(r, ms));
    }
  };
  return () => {
    if (++watchers === 1) void loop(++turn);
    let on = true;
    return () => { if (!on) return; on = false; if (--watchers === 0) turn += 1; };
  };
}
