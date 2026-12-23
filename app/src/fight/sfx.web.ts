// The fight's sound in a browser: Web Audio, so a blow is heard in the frame it lands. If the browser has no audio, or
// blocks it, the fight goes on silent; nothing here can throw into the game.
import { Asset } from 'expo-asset';
import { MUSIC_VOL, SOUNDS, type Sfx, type Sound } from './sounds';

export function makeSfx(startMuted: boolean): Sfx {
  let ctx: AudioContext | null = null, out: GainNode | null = null, muted = startMuted, wanted: number | null = null;
  const bufs = new Map<Sound, AudioBuffer>(), live = new Map<Sound, AudioBufferSourceNode>();
  const start = (s: Sound, vol: number, rate: number, loop = false) => {
    const b = bufs.get(s); if (!ctx || !out || !b || ctx.state !== 'running') return;
    const n = ctx.createBufferSource(), g = ctx.createGain(); n.buffer = b; n.loop = loop; n.playbackRate.value = rate; g.gain.value = vol;
    n.connect(g).connect(out); n.start(); live.set(s, n); n.onended = () => { if (live.get(s) === n) live.delete(s); };
  };
  const stop = (s: Sound) => { try { live.get(s)?.stop(); } catch { /* already over */ } live.delete(s); };
  const beat = () => { if (wanted === null) return stop('beat'); const n = live.get('beat'); if (n) n.playbackRate.setTargetAtTime(wanted, ctx!.currentTime, 0.25); else start('beat', MUSIC_VOL, wanted, true); };
  return {
    unlock() {
      try {
        if (!ctx) {
          ctx = new AudioContext({ latencyHint: 'interactive' }); out = ctx.createGain(); out.gain.value = muted ? 0 : 1;
          const c = ctx.createDynamicsCompressor(); out.connect(c).connect(ctx.destination);
          for (const s of Object.keys(SOUNDS) as Sound[]) fetch(Asset.fromModule(SOUNDS[s]).uri).then((r) => r.arrayBuffer()).then((a) => ctx!.decodeAudioData(a)).then((b) => { bufs.set(s, b); if (s === 'beat') beat(); }).catch((e) => console.warn(`sound ${s}: ${e instanceof Error ? e.message : e}`));
        }
        if (ctx.state !== 'running') ctx.resume().then(beat, () => {});
      } catch { ctx = null; }
    },
    play(s, o = {}) { try { start(s, o.vol ?? 1, o.rate ?? 1); } catch { /* silent is fine */ } },
    stop,
    music(rate) { wanted = rate; try { if (ctx) beat(); } catch { /* silent is fine */ } },
    setMuted(m) { muted = m; if (ctx && out) out.gain.setTargetAtTime(m ? 0 : 1, ctx.currentTime, 0.02); },
    close() { wanted = null; try { void ctx?.close(); } catch { /* closed */ } ctx = null; bufs.clear(); live.clear(); },
  };
}
