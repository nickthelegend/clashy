import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ALREADY_DONE, programCode, programErrorText } from '../src/chain/program-error.ts';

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

test('the "already done" code is the one in the program', () => {
  assert.equal(errors.find((e) => e.name === 'AlreadyDone')?.code, ALREADY_DONE);
});
