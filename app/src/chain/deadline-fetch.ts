// fetch with a deadline, for Android (Dec 16). Android 15 firewalls an app a few seconds after it leaves the foreground
// (opening the wallet for a signature is enough). React Native's OkHttp has no timeouts and runs at most 5 requests per
// host, so requests caught by that firewall hung forever, filled the slots, and every later devnet read queued behind
// them: the squad chest kept "Your share 0%" and screens sat on loading bones until the app was restarted. Every request
// now has a deadline, and the ones still in flight when Clashy comes back to the front are cancelled and sent again
// (once or twice), so the caller just sees a slower answer.
//
// Two holes closed on Dec 23, when a phone run lost its prices for good halfway:
// - A request cancelled just after its answer came in. Expo's Android fetch then marks it failed, and reading its body,
//   which waits only for "completed", never returns. An answer that arrives cancelled is dropped and asked for again.
// - An answer that starts and stalls. fetch settles when the answer starts, so the deadline now runs on over the body.

type AppStates = 'active' | 'background' | string;

/** `raw` with a deadline (90 s for the relay's POSTs, which wait for Solana to confirm; 30 s for the rest). `onAppState`
 *  subscribes to the app going to the back and coming to the front. */
export function deadlineFetch(raw: typeof fetch, relay: string, onAppState: (cb: (s: AppStates) => void) => void): typeof fetch {
  // requests in flight, each with the cancel that frees its OkHttp slot when Clashy comes back to the front
  const inFlight = new Set<() => void>();
  let away = false;
  onAppState((st) => {
    if (st === 'active') {
      if (away) for (const cancel of [...inFlight]) cancel();
      away = false;
    } else if (st === 'background') away = true;
  });
  return (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const outer = init.signal;
    // the sponsor relay's POST /relay waits for Solana to confirm (often 10-20 s on devnet): give it longer
    const ms = (init.method ?? 'GET').toUpperCase() === 'POST' && String(input).startsWith(relay) ? 90_000 : 30_000;
    for (let attempt = 0; ; attempt++) {
      const c = new AbortController();
      let resumed = false;
      const cancel = () => { resumed = true; c.abort(); };
      const relayAbort = () => c.abort();
      if (outer) { if (outer.aborted) c.abort(); else outer.addEventListener('abort', relayAbort); }
      // left running once the answer starts: it ends a body that stalls, and does nothing to one that has arrived
      const t = setTimeout(() => c.abort(), ms);
      const done = () => { clearTimeout(t); outer?.removeEventListener('abort', relayAbort); };
      // cancelled only because Clashy came back to the front: it may have been stuck behind the firewall, or have
      // started a moment before the 'active' event. Send it again (JSON-RPC and relay bodies are plain strings).
      const again = () => resumed && !outer?.aborted && attempt < 2;
      inFlight.add(cancel);
      try {
        const r = await raw(input, { ...init, signal: c.signal });
        if (!c.signal.aborted) return r;
        if (!again()) throw new Error('The request was cancelled.');
      } catch (e) {
        if (!again()) { done(); throw e; }
      } finally {
        inFlight.delete(cancel);
      }
      done();
    }
  }) as typeof fetch;
}
