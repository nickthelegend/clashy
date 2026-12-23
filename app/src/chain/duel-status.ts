// A clash the program ended without a score (a player never made a call, or no fair price came at the bell) pays both stakes
// back and is stored as settled with no winner: 1 and 2 are the players, 3 is a tie. Screens call that refunded, like a
// cancelled one. Read as plain "settled", it told both players they had lost.
export const SETTLED = 5, REFUNDED = 6;
export const duelStatusOf = (d: { status: number; winner: number }) => (d.status === SETTLED && d.winner === 0 ? REFUNDED : d.status);
