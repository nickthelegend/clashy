// MIT · Copyright (c) 2026 Nivesh Gajengi
// What ClashyBot says. Pure functions: data in (read from chain by chain.ts), message out, so they are tested on real
// devnet data without Telegram.
import type { Knockout, Live, Player, Price } from './chain.ts';
import { esc, type Reply } from './telegram.ts';

export const APP = process.env.CLASHY_APP_URL ?? 'https://play.clashy.fun';
export const SITE = process.env.CLASHY_SITE_URL ?? 'https://www.clashy.fun'; // www: the apex redirects, and Telegram fetches photos directly
export const NET_LABEL = process.env.CLASHY_NET_LABEL ?? 'Solana devnet · test USDC';
const CLUSTER = process.env.CLASHY_EXPLORER_CLUSTER ?? 'devnet'; // '' on mainnet
const play: Reply['buttons'] = [[{ text: '⚔️ Play free', url: APP }], [{ text: '📄 White paper', url: `${SITE}/whitepaper` }]];

export const NO_TOKEN = '⚠️ <b>Clashy has no token.</b> No presale, no airdrop. Admins never DM you first and never ask for a seed phrase.';

export const COMMANDS = [
  { command: 'play', description: 'Open Clashy' },
  { command: 'top', description: 'Leaderboard from the chain' },
  { command: 'kos', description: 'Latest knockouts' },
  { command: 'live', description: 'Open duels, Royales and squads right now' },
  { command: 'price', description: 'Live prices from the Clashy crank, e.g. /price SOL' },
  { command: 'clash', description: 'Call someone out: /clash @friend' },
  { command: 'status', description: 'Is everything running?' },
  { command: 'whitepaper', description: 'The Clashy white paper' },
  { command: 'rules', description: 'Group rules' },
  { command: 'help', description: 'All commands' },
];

export function start(): Reply {
  return {
    text: [
      '<b>Welcome to Clashy ⚔️</b>',
      'Clash a rival on the same coin. Long or short. Best return at the bell wins.',
      '',
      `Squads, clan wars and 150+ games on live prices. Now on ${esc(NET_LABEL)}.`,
      '',
      NO_TOKEN,
    ].join('\n'),
    buttons: play,
  };
}

export function help(): Reply {
  return { text: ['<b>ClashyBot commands</b>', ...COMMANDS.map((c) => `/${c.command} · ${esc(c.description)}`)].join('\n'), buttons: play };
}

export function rules(): Reply {
  return {
    text: [
      '<b>Clashy Arena rules</b>',
      '1. Trash talk the trade, not the person.',
      '2. No shilling, no token talk, no paid groups.',
      '3. No DMs offering "support": real support is only here.',
      '4. Bugs and ideas go in their topics; we read every one.',
      '5. 18+ only.',
      '',
      NO_TOKEN,
    ].join('\n'),
  };
}

export const whitepaper = (): Reply => ({ text: '📄 <b>Clashy white paper v0.1</b>: the game, the tech, the business model and the roadmap.', buttons: [[{ text: 'Read the white paper', url: `${SITE}/whitepaper` }]] });
export const playReply = (): Reply => ({ text: `⚔️ Play Clashy free on ${esc(NET_LABEL)}.`, buttons: play });

const pct = (bps: number) => `${bps >= 0 ? '+' : ''}${(bps / 100).toFixed(2)}%`;
const medal = (i: number) => ['🥇', '🥈', '🥉'][i] ?? `${i + 1}.`;

export function top(rows: Player[], name: Record<string, string>): Reply {
  if (!rows.length) return { text: `🏆 <b>Leaderboard</b>\nNo finished duels on ${esc(NET_LABEL)} yet. Be the first:`, buttons: play };
  return {
    text: ['🏆 <b>Leaderboard</b> (on chain)', ...rows.map((p, i) => `${medal(i)} <b>${esc(name[p.owner] ?? p.owner)}</b> · ${p.rp} RP · Elo ${p.rating} · ${p.wins}W ${p.losses}L`), '', `<i>${esc(NET_LABEL)}</i>`].join('\n'),
    buttons: [[{ text: 'Full leaderboard', url: `${APP}/leaderboard` }]],
  };
}

export function knockout(k: Knockout, name: Record<string, string>): Reply {
  const w = esc(name[k.winner] ?? k.winner), l = esc(name[k.loser] ?? k.loser);
  const head = k.draw ? `🤝 <b>Draw</b> on ${k.coin}` : k.ko ? `💥 <b>KNOCKOUT!</b> ${w} KO'd ${l} on ${k.coin}` : `⚔️ <b>${w}</b> beat ${l} on ${k.coin}`;
  return {
    text: [head, `${w} ${pct(k.winnerPnlBps)} vs ${l} ${pct(k.loserPnlBps)} · ${k.stakeUsd.toFixed(2)} USDC each`, `<a href="https://explorer.solana.com/address/${k.key}${CLUSTER ? `?cluster=${CLUSTER}` : ''}">On-chain receipt</a>`].join('\n'),
    photo: `${SITE}/api/ko-card?d=${k.key}`,
    buttons: [[{ text: '⚔️ Clash back', url: `${APP}/onchain` }, { text: '🔗 Share', url: `${SITE}/ko/${k.key}` }]],
  };
}

export function kos(list: Knockout[], name: Record<string, string>): Reply {
  if (!list.length) return { text: `No finished duels on ${esc(NET_LABEL)} yet.`, buttons: play };
  return {
    text: ['⚔️ <b>Latest duels</b>', ...list.map((k) => `${k.ko ? '💥' : k.draw ? '🤝' : '⚔️'} ${esc(name[k.winner] ?? k.winner)} ${k.draw ? 'drew' : 'beat'} ${esc(name[k.loser] ?? k.loser)} · ${k.coin} · ${pct(k.winnerPnlBps)}`)].join('\n'),
    buttons: [[{ text: '⚔️ Clash now', url: `${APP}/onchain` }]],
  };
}

export function liveReply(l: Live): Reply {
  return {
    text: [`🟢 <b>Right now</b> on ${esc(NET_LABEL)}`, `Open duels: <b>${l.openDuels}</b>`, `Open Royales: <b>${l.openRoyales}</b>`, `Squads: <b>${l.squads}</b>`, `Players: <b>${l.players}</b>`].join('\n'),
    buttons: [[{ text: '⚔️ Join a duel', url: `${APP}/onchain` }]],
  };
}

export function priceReply(all: Price[], want?: string): Reply {
  const sym = want?.trim().toUpperCase().replace(/^\$/, '');
  const rows = sym ? all.filter((p) => p.symbol === sym) : all;
  if (sym && !rows.length) return { text: `No Clashy feed for ${esc(sym)}. Feeds: ${all.map((p) => p.symbol).join(', ') || 'none yet'}.` };
  if (!rows.length) return { text: 'The price feeds are empty: the crank has not written yet.' };
  const fmt = (n: number) => n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : n.toFixed(n < 1 ? 6 : 2);
  return { text: ['📈 <b>Clashy prices</b> (crank feeds on chain)', ...rows.map((p) => `${p.symbol} <b>$${fmt(p.price)}</b>${p.ageSecs > 60 ? ` · ⚠️ ${p.ageSecs}s old` : ''}`)].join('\n') };
}

/** /clash @friend: a call-out with the duel lobby link. */
export function clash(from: string, arg?: string): Reply {
  const target = (arg ?? '').trim().split(/\s+/)[0];
  if (!target) return { text: 'Who are you calling out? Try <code>/clash @friend</code>.' };
  return {
    text: `⚔️ <b>${esc(target)}</b>, ${esc(from)} is calling you out! Same coin, long or short, best return at the bell wins.`,
    buttons: [[{ text: 'Accept the clash', url: `${APP}/onchain` }]],
  };
}

export type Health = { name: string; ok: boolean; detail: string };
export function status(rows: Health[]): Reply {
  const allOk = rows.every((r) => r.ok);
  return { text: [`${allOk ? '🟢' : '🟠'} <b>Clashy status</b> (${esc(NET_LABEL)})`, ...rows.map((r) => `${r.ok ? '✅' : '❌'} ${esc(r.name)}: ${esc(r.detail)}`)].join('\n') };
}

export function welcome(names: string[]): Reply {
  return { text: `Welcome ${names.map(esc).join(', ')} 👋 Tap /play to clash, /rules for the rules.\n\n${NO_TOKEN}`, buttons: play };
}

/** Messages that look like the usual crypto-group scams get a public warning (the bot never deletes or bans). */
const SCAM = /\b(airdrop|presale|pre-sale|token launch|whitelist spot|seed phrase|recovery phrase|private key|dm me|contact (our )?support|claim your|validate your wallet|connect your wallet to)\b/i;
export const looksLikeScam = (text: string) => SCAM.test(text);
export const scamWarning = (): Reply => ({ text: `🚨 Careful. ${NO_TOKEN}\nReal support happens only in this group.` });
