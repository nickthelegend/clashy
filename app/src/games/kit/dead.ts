// What a round does when prices stand still and nobody can win or lose it (a US stock at night).

/** After `flat` dead windows in a row: play on, move to one of `others` markets not tried yet, or give the stake back. */
export function afterDeadRounds(flat: number, others: number): 'stay' | 'move' | 'stop' {
  if (flat >= 6) return 'stop';
  return flat >= 2 && flat % 2 === 0 && others > 0 ? 'move' : 'stay';
}
