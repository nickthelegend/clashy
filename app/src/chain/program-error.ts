// A failed transaction in plain words. The relay and RPC nodes answer with the raw code ("{"InstructionError":[0,
// {"Custom":6016}]}"); the program's own message for it is in its IDL. Pure, so tests/program-error.test.ts runs it as is.

export type IdlError = { code: number; msg?: string };

/** The program's error code in a raw failure, or null. Reads both the JSON and the "custom program error: 0x1780" forms. */
export function programCode(raw: string): number | null {
  const j = raw.match(/"?Custom\\?"?\s*:\s*(\d+)/);
  if (j) return Number(j[1]);
  const h = raw.match(/custom program error: 0x([0-9a-f]+)/i);
  return h ? parseInt(h[1], 16) : null;
}

/** Clashy's ClashyError::AlreadyDone: the other phone, or the keeper, did this step first. */
export const ALREADY_DONE = 6016;

/** Where the program's wording is wrong for the person reading it: everyone starts with a 50 USDC daily limit they never set. */
const SAY: Record<number, string> = {
  6055: 'You’re on the break you set.',
  6056: 'That’s over your daily limit. Change it in Settings.',
};

/** The program's own words for a raw failure, a plain line for one it has no words for, or null when it isn't one. */
export function programErrorText(raw: string, errors: IdlError[]): string | null {
  const code = programCode(raw);
  if (code !== null) return SAY[code] ?? errors.find((e) => e.code === code)?.msg ?? 'That didn’t go through. Try again.';
  return /InstructionError|Simulation failed/.test(raw) ? 'That didn’t go through. Try again.' : null;
}
