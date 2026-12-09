// The offensive-name filter: slurs are caught through case, spacing, digits and punctuation; ordinary names are not.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offensiveName } from '../src/names.ts';

test('slurs in pool and coin names are caught however they are spelled', () => {
  for (const n of ['NIGGACOIN / SOL', 'n1gga coin', 'Nig-ga Inu', 'FAGGOT', 'retard.sol']) assert.equal(offensiveName(n), true, n);
});
test('ordinary meme names, including near misses, are dealt', () => {
  for (const n of ['Raccoon / SOL', 'Tycoon', 'BONK / SOL', 'dogwifhat', 'Niger Delta Oil', 'Pudgy Penguins', 'TRUMPBULL / SOL']) assert.equal(offensiveName(n), false, n);
});
