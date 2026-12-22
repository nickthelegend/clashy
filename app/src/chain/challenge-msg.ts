// A clash challenge sent as an ordinary chat message: words anyone can read plus the clash's public link. The app draws
// a message that is nothing but this as a card (src/ui/challenge-card.tsx). Pure, so tests/match.test.ts runs it as is.

export const challengeText = (stake: string, link: string) => `Clash me for ${stake} ⚔️ ${link}`;

const ONLY = /^(?:Clash me for [^\n]{1,40} ⚔️ )?https:\/\/(?:www|play)\.clashy\.fun\/c\/([1-9A-HJ-NP-Za-km-z]{32,44})(?:\?ref=[\w.-]{1,64})?$/;
/** The clash a message challenges you to, when the message is only that. */
export const challengeIn = (text: string): string | null => text.trim().match(ONLY)?.[1] ?? null;
