// Web Crypto on phones (Nov 27). Hermes has neither crypto.getRandomValues (the device test wallet's Keypair.generate
// and every 32-byte random secret) nor crypto.subtle.digest (the sealed pick's SHA-256 commitment). expo-crypto provides
// both from the OS's secure random source and hashing. Loaded by index.js before anything imports @solana/web3.js,
// whose crypto helpers capture globalThis.crypto when they load. The web build keeps the browser's own Web Crypto.
//
// Buffer.subarray on phones (Dec 12). Hermes ignores Symbol.species, so the `buffer` package's Buffer#subarray (inherited
// from Uint8Array) returns a plain Uint8Array with no .equals(). Anchor's account decoder calls
// data.subarray(0, 8).equals(discriminator), so every Anchor account read (open clashes, the fee) failed on iPhone with
// "undefined is not a function". This keeps subarray returning a Buffer, as browsers already do.
//
// fetch with a deadline on Android (Dec 16). Android 15 firewalls an app a few seconds after it leaves the foreground
// (opening the wallet for a signature is enough). React Native's OkHttp has no timeouts and runs at most 5 requests per
// host, so requests caught by that firewall hung forever, filled the slots, and every later devnet read queued behind
// them: the squad chest kept "Your share 0%" and screens sat on loading bones until the app was restarted. Every request
// now has a deadline, and the ones still in flight when Clashy comes back to the front are cancelled and sent again
// (once or twice), so the caller just sees a slower answer. The deadline covers the whole answer (Dec 23): since Expo's
// fetch streams, it settles when the answer starts, and one that stalled halfway kept its caller waiting and its slot
// taken. Installed here, before @solana/web3.js captures globalThis.fetch.
import { Buffer } from 'buffer';
import * as ExpoCrypto from 'expo-crypto';
import { AppState, Platform } from 'react-native';

if (Platform.OS !== 'web') {
  const sub = Uint8Array.prototype.subarray;
  Buffer.prototype.subarray = function subarray(this: Buffer, begin?: number, end?: number) {
    return Object.setPrototypeOf(sub.call(this, begin, end), Buffer.prototype) as Buffer;
  } as typeof Buffer.prototype.subarray;

  const g = globalThis as unknown as { crypto?: Record<string, unknown> };
  const c = (g.crypto ??= {});
  if (typeof c.getRandomValues !== 'function') {
    c.getRandomValues = <T extends ArrayBufferView>(a: T) => ExpoCrypto.getRandomValues(a as unknown as Uint8Array) as unknown as T;
  }
  if (!c.subtle) {
    c.subtle = {
      digest: async (alg: string | { name: string }, data: ArrayBuffer | ArrayBufferView) => {
        const name = typeof alg === 'string' ? alg : alg.name;
        if (name.toUpperCase() !== 'SHA-256') throw new Error(`crypto.subtle.digest: only SHA-256 on phones, not ${name}`);
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        return ExpoCrypto.digest(ExpoCrypto.CryptoDigestAlgorithm.SHA256, bytes as Uint8Array<ArrayBuffer>);
      },
    };
  }
}

if (Platform.OS === 'android') {
  const raw = globalThis.fetch.bind(globalThis);
  const relay = process.env.EXPO_PUBLIC_CLASHY_SPONSOR || '\u0000';
  // requests in flight, each with the cancel that frees its OkHttp slot when Clashy comes back to the front
  const inFlight = new Set<() => void>();
  let away = false;
  AppState.addEventListener('change', (st) => {
    if (st === 'active') {
      if (away) for (const cancel of [...inFlight]) cancel();
      away = false;
    } else if (st === 'background') away = true;
  });
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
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
      inFlight.add(cancel);
      try {
        return await raw(input, { ...init, signal: c.signal });
      } catch (e) {
        done();
        // cancelled only because Clashy came back to the front: it may have been stuck behind the firewall, or have
        // started a moment before the 'active' event. Send it again (JSON-RPC and relay bodies are plain strings).
        if (resumed && !outer?.aborted && attempt < 2) continue;
        throw e;
      } finally {
        inFlight.delete(cancel);
      }
    }
  }) as typeof fetch;
}
