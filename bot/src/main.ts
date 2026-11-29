// MIT · Copyright (c) 2026 Nivesh Gajengi
// ClashyBot: the Clashy Telegram bot. Answers commands with live on-chain data, posts every finished duel (and every
// knockout) to the feed chat, welcomes new members and warns on scam-looking messages.
//
//   CLASHY_TELEGRAM_TOKEN   the bot token from @BotFather (required; never printed)
//   CLASHY_TG_FEED_CHAT     chat id or @channel where finished duels and the daily leaderboard are posted (optional)
//   CLASHY_BASE             Solana RPC of the Clashy program (default MagicBlock devnet)
//   CLASHY_RELAY / CLASHY_PHOENIX   health URLs for /status (optional)
//   CLASHY_BOT_DATA         folder for the feed cursor (default ./data)
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import * as chain from './chain.ts';
import * as say from './replies.ts';
import { Telegram, type Message } from './telegram.ts';

const token = process.env.CLASHY_TELEGRAM_TOKEN;
if (!token) { console.error('Setup required: set CLASHY_TELEGRAM_TOKEN (create the bot with @BotFather, then put its token in the env file)'); process.exit(1); }
const tg = new Telegram(token);
const FEED = process.env.CLASHY_TG_FEED_CHAT || null;
const DATA = process.env.CLASHY_BOT_DATA ?? fileURLToPath(new URL('../data', import.meta.url));
const RELAY = process.env.CLASHY_RELAY ?? 'https://clashy-relay.201-18-198-162.sslip.io';
const PHOENIX = process.env.CLASHY_PHOENIX ?? 'https://clashy-phoenix.201-18-198-162.sslip.io';
const LEADERBOARD_HOUR_UTC = Number(process.env.CLASHY_TG_LEADERBOARD_HOUR ?? 18);
mkdirSync(DATA, { recursive: true });
const STATE = `${DATA}/state.json`;
type State = { offset: number; lastDuelTs: number; lastBoardDay: string };
const state: State = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { offset: 0, lastDuelTs: Math.floor(Date.now() / 1000), lastBoardDay: '' };
const save = () => writeFileSync(STATE, JSON.stringify(state));

async function health(): Promise<say.Health[]> {
  const get = async (url: string) => { const r = await fetch(url, { signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
  const out: say.Health[] = [];
  try { const p = await chain.prices(); const age = Math.min(...p.map((x) => x.ageSecs)); out.push({ name: 'Price crank', ok: p.length > 0 && age < 60, detail: p.length ? `last write ${age}s ago` : 'no feeds' }); }
  catch (e) { out.push({ name: 'Price crank', ok: false, detail: (e as Error).message }); }
  try { const i = await get(`${RELAY}/info`); out.push({ name: 'Relay (gasless)', ok: true, detail: `up, faucet ${i.faucet ? 'on' : 'off'}` }); }
  catch (e) { out.push({ name: 'Relay (gasless)', ok: false, detail: (e as Error).message }); }
  try { const h = await get(`${PHOENIX}/status`); out.push({ name: 'Venue hedger', ok: !h.setupRequired && !h.lastError, detail: `${h.mode}, ${h.open} open hedges${h.lastError ? `, error: ${h.lastError}` : ''}` }); }
  catch (e) { out.push({ name: 'Venue hedger', ok: false, detail: (e as Error).message }); }
  return out;
}

async function answer(m: Message) {
  const text = m.text ?? '';
  const [cmdRaw, ...rest] = text.trim().split(/\s+/);
  const cmd = cmdRaw.startsWith('/') ? cmdRaw.slice(1).split('@')[0].toLowerCase() : '';
  const arg = rest.join(' ');
  const from = m.from?.username ? `@${m.from.username}` : (m.from?.first_name ?? 'Someone');
  const reply = async (r: say.Reply) => { await tg.send(m.chat.id, r, m.message_id); };
  try {
    switch (cmd) {
      case 'start': return reply(say.start());
      case 'help': return reply(say.help());
      case 'play': return reply(say.playReply());
      case 'rules': return reply(say.rules());
      case 'whitepaper': return reply(say.whitepaper());
      case 'top': { const rows = await chain.leaderboard(10); return reply(say.top(rows, await chain.names(rows.map((r) => r.owner)))); }
      case 'kos': { const l = (await chain.settledDuels()).slice(0, 8); return reply(say.kos(l, await chain.names(l.flatMap((k) => [k.winner, k.loser])))); }
      case 'live': return reply(say.liveReply(await chain.live()));
      case 'price': return reply(say.priceReply(await chain.prices(), arg || undefined));
      case 'clash': return reply(say.clash(from, arg));
      case 'status': return reply(say.status(await health()));
    }
    if (!cmd && m.chat.type !== 'private' && say.looksLikeScam(text)) return reply(say.scamWarning());
  } catch (e) {
    console.error(`[bot] /${cmd}: ${(e as Error).message}`);
    await reply({ text: `Couldn't read that right now: ${(e as Error).message.slice(0, 160)}` }).catch(() => {});
  }
}

async function pollUpdates() {
  for (;;) {
    try {
      const ups = await tg.updates(state.offset);
      for (const u of ups) {
        state.offset = u.update_id + 1;
        const m = u.message;
        if (!m) continue;
        const humans = (m.new_chat_members ?? []).filter((x) => !x.is_bot);
        if (humans.length) await tg.send(m.chat.id, say.welcome(humans.map((x) => (x.username ? `@${x.username}` : x.first_name ?? 'friend')))).catch((e) => console.error(`[bot] welcome: ${e.message}`));
        else if (m.text) await answer(m);
      }
      if (ups.length) save();
    } catch (e) {
      console.error(`[bot] getUpdates: ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

async function feedLoop() {
  if (!FEED) { console.log('[bot] no CLASHY_TG_FEED_CHAT: the duel feed and daily leaderboard are off'); return; }
  for (;;) {
    try {
      const fresh = (await chain.settledDuels(state.lastDuelTs)).reverse(); // oldest first
      if (fresh.length) {
        const names = await chain.names(fresh.flatMap((k) => [k.winner, k.loser]));
        for (const k of fresh.slice(-10)) await tg.send(FEED, say.knockout(k, names));
        state.lastDuelTs = Math.max(state.lastDuelTs, ...fresh.map((k) => k.endTs));
        save();
      }
      const now = new Date();
      const day = now.toISOString().slice(0, 10);
      if (now.getUTCHours() === LEADERBOARD_HOUR_UTC && state.lastBoardDay !== day) {
        const rows = await chain.leaderboard(10);
        await tg.send(FEED, say.top(rows, await chain.names(rows.map((r) => r.owner))));
        state.lastBoardDay = day; save();
      }
    } catch (e) { console.error(`[bot] feed: ${(e as Error).message}`); }
    await new Promise((r) => setTimeout(r, 20_000));
  }
}

const me = await tg.getMe();
await tg.setCommands(say.COMMANDS);
console.log(`[bot] @${me.username} up · program ${chain.program.programId.toBase58()} on ${new URL(chain.RPC).host} · feed ${FEED ?? 'off'}`);
await Promise.all([pollUpdates(), feedLoop()]);
