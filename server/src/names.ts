// Pools and coins whose names carry a slur are left out of the games. A consumer app deals markets to newcomers, so a
// launchpad token named after a slur is skipped, not shown. The data is never altered: the market just isn't dealt.
// Matching ignores case, spaces, digits and punctuation, so "N1gga Coin" and "nigga_coin" both match.
const SLURS = ['nigga', 'nigger', 'faggot', 'kike', 'chink', 'tranny', 'retard', 'wetback', 'raghead'];
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's' };
const flat = (s: string) => s.toLowerCase().replace(/[013457@$]/g, (c) => LEET[c] ?? c).replace(/[^a-z]/g, '');
/** True when a pool or coin name carries a slur. */
export const offensiveName = (name: string) => { const f = flat(name); return SLURS.some((w) => f.includes(w)); };
