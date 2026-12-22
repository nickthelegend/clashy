import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ALREADY_DONE, programCode, programErrorText, relayText, stashWait } from '../src/chain/program-error.ts';

const { errors } = JSON.parse(readFileSync(new URL('../src/chain/idl.json', import.meta.url), 'utf8')) as { errors: { code: number; name: string; msg: string }[] };

test('a raw program failure is shown in the words of the program', () => {
  const raw = 'transaction failed: {"InstructionError":[0,{"Custom":6012}]}';
  assert.equal(programCode(raw), 6012);
  assert.equal(programErrorText(raw, errors), 'The challenge has expired');
  assert.equal(programErrorText('failed: custom program error: 0x177c', errors), 'The challenge has expired');
});

test('an unknown code never shows as JSON, and other errors pass through', () => {
  assert.equal(programErrorText('transaction failed: {"InstructionError":[0,{"Custom":3007}]}', errors), 'That didn’t go through. Try again.');
  assert.equal(programErrorText('Simulation failed. ', errors), 'That didn’t go through. Try again.');
  assert.equal(programErrorText('Pick a rival squad', errors), null);
});

test('the daily limit is never called one the player set: everyone starts with it', () => {
  const code = (name: string) => errors.find((e) => e.name === name)!.code;
  assert.equal(programErrorText(`custom program error: 0x${code('DailyLimit').toString(16)}`, errors), 'That’s over your daily limit. Change it in Settings.');
  assert.equal(programErrorText(`custom program error: 0x${code('OnBreak').toString(16)}`, errors), 'You’re on the break you set.');
});

test('the "already done" code is the one in the program', () => {
  assert.equal(errors.find((e) => e.name === 'AlreadyDone')?.code, ALREADY_DONE);
});

test("a new player hears when their Stash opens, not the relay's list of other things", () => {
  // the relay's own sentence, so a change of wording there fails here
  const relay = readFileSync(new URL('../../chain/scripts/relay-guard.ts', import.meta.url), 'utf8');
  const said = relay.match(/`(new players can create [^`]*)`/)?.[1]?.replace(/\$\{.*?\}(?= min)/, '7');
  assert.ok(said);
  assert.equal(stashWait(said), 'Your Stash opens in 7 min.');
  assert.equal(stashWait('daily limit reached for open stash (1 a day)'), null);
});

test('every cap the relay can hit is said in plain words, from its own source', () => {
  const guard = readFileSync(new URL('../../chain/scripts/relay-guard.ts', import.meta.url), 'utf8');
  // each player-facing refusal (429 and 503, and the "first game" one), with its ${…} parts filled in
  const raws = [...guard.matchAll(/new Refusal\((?:`([^`]*)`|'([^']*)'), (429|503)\)/g)].map((m) => (m[1] ?? m[2]!).replace(/\$\{RENT_QUOTA[^}]*\}/g, '2').replace(/\$\{Math\.ceil[^}]*\}/g, '7').replace(/\$\{k\.replace\(.*?\)\}/g, 'declare war').replace(/\$\{why\}/g, 'low on SOL'));
  assert.ok(raws.length >= 11, `found ${raws.length}`);
  for (const raw of raws) {
    const said = relayText(raw);
    assert.ok(said, `no words for: ${raw}`);
    assert.doesNotMatch(said, /\$|_|relay|rent|sponsor|declare/i);
  }
  assert.equal(relayText('daily limit reached for declare war (2 a day)'), 'You can do that 2 times a day. Try tomorrow.');
  assert.equal(relayText('daily limit reached for open stash (1 a day)'), 'You can do that once a day. Try tomorrow.');
  assert.equal(relayText('This would go over the daily limit you set'), null, 'the program’s own limit keeps its own words');
});
