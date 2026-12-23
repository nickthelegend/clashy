import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

// save.ts keeps its record in the phone's storage; here a small one stands in, so only the reading and counting are tested
const kept = new Map<string, string>();
(globalThis as { __kept?: Map<string, string> }).__kept = kept;
const FAKE = 'data:text/javascript,export default { getItem: async (k) => globalThis.__kept.get(k) ?? null, setItem: async (k, v) => { globalThis.__kept.set(k, v); } };';
registerHooks({ resolve: (s, c, next) => (s === '@react-native-async-storage/async-storage' ? { url: FAKE, shortCircuit: true } : next(s, c)) });
const { NEW_SAVE, after, loadFight, readSave, storeFight } = await import('../src/fight/save.ts');

test('a win brings LASER back a level tougher; a loss keeps him where he is', () => {
  const w = after(NEW_SAVE, { win: true, best: 4 }); assert.deepEqual(w, { level: 2, wins: 1, losses: 0, best: 4 });
  assert.deepEqual(after(w, { win: false, best: 2 }), { level: 2, wins: 1, losses: 1, best: 4 });
});
test('a broken or odd record starts over instead of breaking the fight', () => {
  for (const bad of [null, '', '{', 'null', '7', '[]']) assert.deepEqual(readSave(bad), NEW_SAVE);
  assert.deepEqual(readSave('{"level":-3,"wins":2.9,"losses":"x","best":null}'), { level: 1, wins: 2, losses: 0, best: 0 });
});
test('what is stored comes back', async () => {
  assert.deepEqual(await loadFight(), NEW_SAVE);
  const s = { level: 5, wins: 4, losses: 3, best: 9 }; await storeFight(s); assert.deepEqual(await loadFight(), s);
});
