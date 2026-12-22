// Squad chest: a shared USDC chest on Solana, trades proposed by any member, votes weighted by each member's
// chest shares, and the captain executing passed votes at the live oracle price. Positions are scored at the
// oracle price (paper P&L on the chest's notional); that P&L is the squad's score in squad wars.
// Wars: a captain declares on a rival squad and only members who enlist put money in (up to $5 a side, from their own
// chest shares). In a live war the enlisted members propose, vote (by ticket; two of them must back a trade) and fire
// its trades, each entering at the next price the crank pushes; the better return at the bell takes the pot.
// Opened from the Squads tab with ?clan=<pubkey>. Creating and joining squads lives in /squads/discover.
import { Buffer } from 'buffer';
import { Image } from 'expo-image';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BN, COIN_SYMBOLS, NET, P, PROGRAM_ID, PublicKey, USDC, USDC_MINT, usdcAta, base, basePriceOf, byClan, clanName, pnlBps,
} from '@/chain/client';
import { reader } from '@/chain/reads';
import { clanLevel, readClanServer, usePoll, useProfiles, type Profile } from '@/chain/social';
import { fmtSquadScore, readSquadRules } from '@/chain/squads';
import { TxStrip, WalletCard, errText, short, useChain } from '@/chain/useChain';
import { TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { AmountSheet } from '@/ui/amount';
import {
  BigGo, CoinTile, DirPick, HeadAction, MemberRow, PastWar, Pills, PositionCard, RivalRow, SectionHead, SquadVersus, TradeCard, fmtLeft,
} from '@/ui/chest';
import { ClayLoop } from '@/ui/clay';
import { ART, BackBtn, Btn, ErrorLine, Money, Pending, Row, SearchBar, SkeletonRows, Bone, Txt } from '@/ui/kit';
import { useColumnWidth, useDeskColumn, useLayout } from '@/ui/layout';
import { BigBtn, Poster } from '@/ui/stage';
import { usdcAmt } from '@/ui/money-copy';
import { Sheet } from '@/ui/sheet';
import { Badge, Facts, GOLD } from '@/ui/squads/parts';
import { C, FONT, S, fmtUsd } from '@/ui/tokens';
import { useMoneyGate } from '@/ui/money-gate';
import { acceptBlock, captainReadyAt, declaredPhase, fmtSpan, missedEntry, returnNow, suggestBlock, ticketShare, tradePnl, voteSecs, warTradeLine, warTradeState, yesVoterCount } from '@/chain/war-rules';
import { isTestSquadName } from '@/data/hidden';
import { LiteCopyButton, LiteSquadCalls, useLiteSquadCalls } from '@/ui/lite-squad';

type ClanView = { key: PublicKey; name: string; captain: PublicKey; crest: number; members: number; chest: number; shares: number; openVotes: number; positionsOpen: number; score: number; proposals: number; war: PublicKey; wins: number; losses: number };
type PropView = { key: PublicKey; id: number; proposer: PublicKey; coin: number; side: number; lev: number; sizeBps: number; yes: number; no: number; deadline: number; status: number; myVote: boolean;
  /** War trades: how many different members voted yes (round 5: two must, once two or more are enlisted). */
  yesVoters: number };
type WarView = { key: PublicKey; a: PublicKey; b: PublicKey; nonce: number; stake: number; startTs: number; endTs: number; duration: number; baseA: number; baseB: number; chestA: number; chestB: number; returnBps: number[]; status: number; winner: number;
  rentPayer: PublicKey;
  /** The enlisted pot (null on a pre-round-3 war): state 0 open, 1 live, 2 settled, 3 refund; per side enlisted USDC. */
  pool: { state: number; enlisted: number[]; tickets: number[]; payout: number[]; paid: number[] } | null;
  /** This wallet's enlisted ticket in the war, if any. */
  myTicket: { side: number; amount: number } | null;
  /** Every enlisted ticket (round 5, R5-2: who holds how much of each side, shown read-only on the war card). */
  holders: { wallet: PublicKey; side: number; amount: number }[] };
type PosView = { key: PublicKey; id: number; coin: number; side: number; lev: number; notional: number; entry: number; exit: number; pnl: number; open: boolean; openedAt: number; closedAt: number };
/** Where an action's error is shown: next to the thing that was tapped. */
type Spot = 'chest' | 'trades' | 'war' | 'leave';

/** USDC base units to dollars. */
const usd = (u: number) => u / USDC;
/** Proposal status of a war trade (round 4): voted by tickets, see chain/programs/clashy/src/state.rs. */
const WAR_OPEN = 3;
/** Each squad's war stake, in USDC (at most half its chest). */
const WAR_STAKE_USDC = 5;
const WAR_LENGTHS = [{ key: '120', label: '2 min' }, { key: '3600', label: '1 hour' }, { key: '86400', label: '1 day' }] as const;
const SIZES = [{ key: '2500', label: '25%' }, { key: '5000', label: '50%' }, { key: '10000', label: '100%' }] as const;
const LEVS = [{ key: '1', label: '1×' }, { key: '5', label: '5×' }, { key: '10', label: '10×' }, { key: '20', label: '20×' }] as const;
const pctTxt = (bps: number) => `${bps > 0.5 ? '+' : bps < -0.5 ? '−' : ''}${(Math.abs(bps) / 100).toFixed(2)}%`;

export default function OnchainClan() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const colW = useColumnWidth(720);
  const { desk } = useLayout();
  const chain = useChain();
  const { me: wallet, sponsor, progs, bal, busy, guard, onBase, err, setErr, tick, txs } = chain;
  const gate = useMoneyGate();
  // ?clan=<pubkey>: act on that squad (players can be in many); otherwise the main squad (Player.clan)
  const { clan: wantClan } = useLocalSearchParams<{ clan?: string }>();

  const [clans, setClans] = useState<ClanView[]>([]);
  const [mine, setMine] = useState<ClanView | null>(null);
  const [myDeposit, setMyDeposit] = useState(0);
  const [myShares, setMyShares] = useState(0);
  const [props, setProps] = useState<PropView[]>([]);
  const [positions, setPositions] = useState<PosView[]>([]);
  const [prices, setPrices] = useState<(number | null)[]>([null, null, null]);
  const [rivalOpen, setRivalOpen] = useState<Pick<PosView, 'coin' | 'side' | 'lev' | 'notional' | 'entry'>[]>([]);
  const [now, setNow] = useState(Date.now() / 1000);
  const [loadErr, setLoadErr] = useState<string>();
  /** Which wallet + squad the last completed read was for (so the empty state never flashes before the first read). */
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [publicWars, setPublicWars] = useState<{ id: string; names: string; pot: number }[]>([]);
  const [wars, setWars] = useState<WarView[]>([]);
  /** The squad rules, and when this squad's captain took over (null: its founder still leads). */
  const [rules, setRules] = useState<{ tenure: number; notice: number; since: number | null } | null>(null);
  const [rival, setRival] = useState<string>('');
  const [rivalQ, setRivalQ] = useState('');
  const [warLen, setWarLen] = useState<'120' | '3600' | '86400'>('3600');
  const [spot, setSpot] = useState<Spot | null>(null);
  // drawers
  const [proof, setProof] = useState(false);
  const [amt, setAmt] = useState<'add' | 'out' | null>(null);
  const [proposing, setProposing] = useState(false);
  const [challenging, setChallenging] = useState(false);

  // proposal form
  const [coin, setCoin] = useState<'0' | '1' | '2'>('0');
  const [dir, setDir] = useState<1 | 2>(1);
  // the squad votes on the leverage with the call (the program allows up to 20×); a loss is capped at the trade's size
  const [lev, setLev] = useState<'1' | '5' | '10' | '20'>('10');
  const [size, setSize] = useState<'2500' | '5000' | '10000'>('5000');

  const profiles = useProfiles();
  const names: Map<string, Profile> = profiles.status === 'ready' ? profiles.data : new Map();
  const loadKey = `${wallet?.toBase58() ?? 'none'}:${wantClan ?? ''}`;

  useEffect(() => {
    // squads are public: read them whether or not this device has signed in
    const rp = progs?.base ?? reader;
    let alive = true;
    const load = async () => {
      try {
        const toView = (key: PublicKey, c: any): ClanView => ({
          key, name: clanName(c.name), captain: c.captain, crest: c.crest, members: c.members, chest: Number(c.chest), shares: Number(c.shares), openVotes: c.openVotes, positionsOpen: c.positionsOpen,
          score: Number(c.scorePnl), proposals: Number(c.proposals), war: c.war, wins: c.wins, losses: c.losses,
        });
        const all = (await rp.account.clan.all()).map((a) => toView(a.publicKey, a.account));
        if (!wallet) {
          const active = (await rp.account.war.all()).filter(w => w.account.status === 1);
          const names = new Map(all.map(c => [c.key.toBase58(), c.name]));
          if (alive) setPublicWars(active.map(({ publicKey, account }) => ({
            id: publicKey.toBase58(), names: [account.clanA, account.clanB].map(k => names.get(k.toBase58()) ?? k.toBase58().slice(0, 6)).join(' vs '),
            pot: Number(account.stake) * 2 / 1e6,
          })));
        }
        const player = wallet ? await rp.account.player.fetch(P.player(wallet)).catch(() => null) : null;
        let myKey = player && !player.clan.equals(PublicKey.default) ? player.clan : null;
        if (wantClan && wallet) {
          let want: PublicKey | null = null;
          try { want = new PublicKey(wantClan); } catch { want = null; }
          if (want && (await base.getAccountInfo(P.member(want, wallet)))) myKey = want;
        }
        const my = myKey ? all.find((c) => c.key.equals(myKey)) ?? null : null;
        const px = await Promise.all([0, 1, 2].map((i) => basePriceOf(rp, i).catch(() => null)));
        if (!alive) return;
        setClans(all.sort((a, b) => b.chest - a.chest));
        setMine(my);
        setPrices(px);
        setLoadErr(undefined);
        if (!my || !wallet) { setProps([]); setPositions([]); setMyDeposit(0); setMyShares(0); setWars([]); setLoadedFor(loadKey); return; }
        const [m, ps, pos, warsA, warsB, sq, term] = await Promise.all([
          rp.account.member.fetch(P.member(my.key, wallet)).catch(() => null),
          rp.account.proposal.all(byClan(my.key)),
          rp.account.clanPosition.all(byClan(my.key)),
          rp.account.war.all([{ memcmp: { offset: 8, bytes: my.key.toBase58() } }]),
          rp.account.war.all([{ memcmp: { offset: 40, bytes: my.key.toBase58() } }]),
          readSquadRules(),
          rp.account.squadTerm.fetchNullable(P.squadTerm(my.key)),
        ]);
        const [votes, warVotes] = await Promise.all([
          base.getMultipleAccountsInfo(ps.map((p) => P.vote(p.publicKey, wallet))),
          // a war trade's votes (Vote.proposal sits right after the discriminator): who said yes, for the two-voter rule
          Promise.all(ps.map((p) => (p.account.status === WAR_OPEN ? rp.account.vote.all([{ memcmp: { offset: 8, bytes: p.publicKey.toBase58() } }]) : Promise.resolve([])))),
        ]);
        if (!alive) return;
        setMyDeposit(m ? Number(m.deposit) : 0);
        setMyShares(m ? Number(m.shares) : 0);
        setRules({ ...sq, since: term ? Number(term.since) : null });
        const warRows = [...warsA, ...warsB];
        const fight = warRows.find((w) => w.account.status === 1);
        const [pools, tickets, allTickets, theirs] = await Promise.all([
          rp.account.warPool.fetchMultiple(warRows.map((w) => P.warPool(w.publicKey))),
          rp.account.warTicket.fetchMultiple(warRows.map((w) => P.warTicket(w.publicKey, wallet))),
          // the active wars' tickets (WarTicket.war sits right after the discriminator)
          Promise.all(warRows.map((w) => (w.account.status <= 1 ? rp.account.warTicket.all([{ memcmp: { offset: 8, bytes: w.publicKey.toBase58() } }]) : Promise.resolve([])))),
          // the rival's open trades, so the live score counts both sides'
          fight ? rp.account.clanPosition.all(byClan(fight.account.clanA.equals(my.key) ? fight.account.clanB : fight.account.clanA)) : Promise.resolve([]),
        ]);
        if (!alive) return;
        setRivalOpen(theirs.filter((p) => p.account.open).map((p) => ({ coin: p.account.coin, side: p.account.side, lev: p.account.lev, notional: Number(p.account.notional), entry: Number(p.account.entryPrice) / 1e6 })));
        setWars(warRows.map((w, i) => ({
          key: w.publicKey, a: w.account.clanA, b: w.account.clanB, nonce: Number(w.account.nonce), stake: Number(w.account.stake),
          startTs: Number(w.account.startTs), endTs: Number(w.account.endTs), duration: Number(w.account.duration), baseA: Number(w.account.baseA), baseB: Number(w.account.baseB),
          chestA: Number(w.account.chestA), chestB: Number(w.account.chestB), returnBps: w.account.returnBps.map((x: BN) => Number(x)),
          status: w.account.status, winner: w.account.winner, rentPayer: w.account.rentPayer,
          pool: pools[i] ? { state: pools[i]!.state, enlisted: pools[i]!.enlisted.map((x: BN) => Number(x)), tickets: pools[i]!.tickets, payout: pools[i]!.payout.map((x: BN) => Number(x)), paid: pools[i]!.paid.map((x: BN) => Number(x)) } : null,
          myTicket: tickets[i] ? { side: tickets[i]!.side, amount: Number(tickets[i]!.amount) } : null,
          holders: allTickets[i]!.map((t) => ({ wallet: t.account.wallet, side: t.account.side, amount: Number(t.account.amount) })).sort((x, y) => y.amount - x.amount),
        })).sort((x, y) => y.nonce - x.nonce));
        setProps(ps.map((p, i) => ({
          key: p.publicKey, id: Number(p.account.id), proposer: p.account.proposer, coin: p.account.coin, side: p.account.side, lev: p.account.lev,
          sizeBps: p.account.sizeBps, yes: Number(p.account.yes), no: Number(p.account.no), deadline: Number(p.account.deadline), status: p.account.status, myVote: !!votes[i],
          yesVoters: yesVoterCount(warVotes[i]!.map((v) => ({ voter: v.account.voter.toBase58(), yes: v.account.yes }))),
        })).sort((a, b) => b.id - a.id));
        setPositions(pos.map((p) => ({
          key: p.publicKey, id: Number(p.account.proposal), coin: p.account.coin, side: p.account.side, lev: p.account.lev, notional: Number(p.account.notional),
          entry: Number(p.account.entryPrice) / 1e6, exit: Number(p.account.exitPrice) / 1e6, pnl: Number(p.account.pnl), open: p.account.open, openedAt: Number(p.account.openedAt), closedAt: Number(p.account.closedAt),
        })).sort((a, b) => Number(b.open) - Number(a.open) || b.id - a.id));
        setLoadedFor(loadKey);
      } catch (e) { if (alive) { setLoadErr(`Cannot read squads from ${NET.label}: ${errText(e)}`); setLoadedFor(loadKey); } }
    };
    load();
    const h = setInterval(load, 2000);
    const c = setInterval(() => setNow(Date.now() / 1000), 500);
    return () => { alive = false; clearInterval(h); clearInterval(c); };
  }, [progs, wallet, tick, wantClan]); // eslint-disable-line react-hooks/exhaustive-deps

  // members (and their names) for the avatar row
  const server = usePoll(() => (mine ? readClanServer(mine.key) : Promise.resolve(null)), 6000, [mine?.key.toBase58(), tick]);
  // Mainnet Lite: this squad's calls copied on mainnet, each member's own position (src/ui/lite-squad.tsx)
  const lite = useLiteSquadCalls(mine?.key.toBase58());

  const captain = !!(mine && wallet && mine.captain.equals(wallet));
  // round 5 (R5-4): Clan.war is set from the declaration (the captaincy is frozen from then), not only once it's live
  const warLocked = !!mine && !mine.war.equals(PublicKey.default);
  // round 4 (R4-1/R4-2): in a live war, trades are proposed, voted and fired by the enlisted members, weighted by their
  // tickets (the war and my ticket go along with each call); positions are marked at the bell by the crank. While the
  // war is only declared the squad trades its chest as usual (the war still goes along, so the program can tell).
  const myWar = warLocked ? wars.find((w) => w.key.equals(mine!.war)) ?? null : null;
  const warLive = myWar?.status === 1;
  const warSide = myWar && mine ? (myWar.a.equals(mine.key) ? 0 : 1) : 0;
  // what a trade's size is a share of: in a war, what the squad had when it started (the chest plus what was enlisted)
  const warMoney = myWar ? (warSide === 0 ? myWar.chestA : myWar.chestB) : 0;
  const tradeMoney = warLive ? warMoney : mine?.chest ?? 0;
  const cantSuggest = suggestBlock({ now, war: warLive ? myWar : null, ticket: !!myWar?.myTicket, shares: myShares, allShares: mine?.shares ?? 0, captain });
  const voteFor = voteSecs(now, warLive ? myWar : null);
  const ro = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false });
  const seat = () => [ro(mine!.war), ro(P.warTicket(mine!.war, wallet!))];

  // what this player just did, by account: the next read of the chain can still be from before it, and showing the old
  // button again invites a second tap
  const [did, setDid] = useState<Record<string, true>>({});
  const done = (k: PublicKey) => setDid((d) => ({ ...d, [k.toBase58()]: true }));

  /** Runs a guarded action and remembers where its error belongs. */
  const at = (s: Spot, fn: () => Promise<void>) => { setSpot(s); return fn(); };

  const leave = guard('leave', () => onBase(`Leave ${mine!.name}`, () => progs!.base.methods.leaveClan().accountsPartial({ wallet: wallet!, clan: mine!.key, member: P.member(mine!.key, wallet!), rentPayer: sponsor! }).rpc()));
  const propose = guard('propose', async () => {
    const prop = P.proposal(mine!.key, mine!.proposals);
    const what = `${dir === 1 ? "Long" : "Short"} ${COIN_SYMBOLS[+coin]} ${lev}× · ${+size / 100}% of ${warLive ? 'the squad’s money' : 'chest'}`;
    await onBase(`Propose ${what}`, () => progs!.base.methods.propose(+coin, dir, +lev, +size, new BN(voteSecs(Date.now() / 1000, warLive ? myWar : null))).accountsPartial({ wallet: wallet!, payer: sponsor!, clan: mine!.key, member: P.member(mine!.key, wallet!), proposal: prop }).remainingAccounts(warLocked ? seat() : []).rpc());
    setProposing(false);
  });
  const vote = (p: PropView, yes: boolean) => guard(`vote-${p.id}`, async () => { await onBase(`Vote ${yes ? 'yes' : 'no'} on #${p.id}`, () => progs!.base.methods.vote(yes).accountsPartial({ wallet: wallet!, payer: sponsor!, clan: mine!.key, member: P.member(mine!.key, wallet!), proposal: p.key, vote: P.vote(p.key, wallet!) }).remainingAccounts(p.status === WAR_OPEN && warLocked ? [...seat(), ro(P.warPool(mine!.war))] : []).rpc()); done(P.vote(p.key, wallet!)); })();
  /** Round 5 (R5-1/R5-2): a war trade also carries every open position of the squad (one direction per coin, at most a
   *  full-size 20× trade in all) and two members' yes votes; its entry is set by the crank's next price push. */
  const execute = (p: PropView) => guard(`exec-${p.id}`, async () => {
    const war = p.status === WAR_OPEN;
    const extra = war ? [
      ro(P.warTicket(mine!.war, wallet!)), ro(P.warPool(mine!.war)),
      ...positions.filter((x) => x.open).map((x) => ro(x.key)),
      ...(await progs!.base.account.vote.all([{ memcmp: { offset: 8, bytes: p.key.toBase58() } }])).filter((v) => v.account.yes).slice(0, 2).map((v) => ro(v.publicKey)),
    ] : [];
    await onBase(war ? `Fire war trade #${p.id} (entry at the next price)` : `Execute #${p.id} at the oracle price`, () => progs!.base.methods.executeProposal().accountsPartial({ captain: wallet!, payer: sponsor!, clan: mine!.key, proposal: p.key, position: P.position(mine!.key, p.id), price: P.baseFeed(p.coin), war: warLocked ? mine!.war : null })
      .remainingAccounts(extra).rpc());
    done(p.key);
  })();
  const reject = (p: PropView) => guard(`rej-${p.id}`, async () => { await onBase(`Close failed vote #${p.id}`, () => progs!.base.methods.rejectProposal().accountsPartial({ clan: mine!.key, proposal: p.key }).rpc()); done(p.key); })();
  const closePos = (p: PosView) => guard(`close-${p.id}`, async () => { await onBase(`Close position #${p.id}`, () => progs!.base.methods.closePosition().accountsPartial({ closer: wallet!, clan: mine!.key, position: p.key, price: P.baseFeed(p.coin), war: warLocked ? mine!.war : null }).rpc()); done(p.key); })();

  const byKey = (k: PublicKey) => clans.find((c) => c.key.equals(k));
  const declare = guard('declare', async () => {
    if (!(await gate.ensure())) return; // 18+ once, and not where money play is off (src/ui/money-gate.tsx)
    const b = clans.find((c) => c.name === rival);
    if (!b) throw new Error('Pick a rival squad');
    const nonce = Date.now();
    const war = PublicKey.findProgramAddressSync([Buffer.from('war'), mine!.key.toBuffer(), b.key.toBuffer(), new BN(nonce).toArrayLike(Buffer, 'le', 8)], PROGRAM_ID)[0];
    // declaring moves no money: members of both squads enlist their own shares, up to the stake per side
    await onBase(`Declare war on ${b.name}`, () => progs!.base.methods.declareWar(new BN(nonce), new BN(WAR_STAKE_USDC * USDC), new BN(+warLen))
      .accountsPartial({ captain: wallet!, payer: sponsor!, clanA: mine!.key, clanB: b.key, war, pool: P.warPool(war), vault: P.vault(war), usdcMint: USDC_MINT, termA: P.squadTerm(mine!.key) }).rpc());
    setChallenging(false);
  });
  const acceptWar = (w: WarView) => guard(`accept-${w.nonce}`, async () => (await gate.ensure()) && onBase(`Accept war from ${byKey(w.a)?.name ?? 'rival'}`, () => progs!.base.methods.acceptWar()
    .accountsPartial({
      captain: wallet!, clanA: w.a, clanB: w.b, war: w.key, pool: P.warPool(w.key), termA: P.squadTerm(w.a), termB: P.squadTerm(w.b),
      aCaptainInB: P.member(w.b, byKey(w.a)!.captain), bCaptainInA: P.member(w.a, byKey(w.b)!.captain),
    }).rpc()))();
  const cancelWar = (w: WarView) => guard(`cancelwar-${w.nonce}`, () => onBase('Withdraw the declaration', () => progs!.base.methods.cancelWar()
    .accountsPartial({ captain: wallet!, clanA: w.a, chestA: P.chest(w.a), war: w.key, vault: P.vault(w.key), rentPayer: w.rentPayer, pool: P.warPool(w.key) }).rpc()))();
  /** Enlists my shares in a declared war, up to one stake's worth (round 4: a side may enlist past the stake; only the
   *  stake is at risk and the rest comes back pro rata). */
  const enlistWar = (w: WarView) => guard(`enlist-${w.nonce}`, async () => {
    if (!(await gate.ensure())) return;
    const shares = Math.min(myShares, Math.floor((w.stake * mine!.shares) / Math.max(1, mine!.chest)));
    if (shares <= 0) throw new Error('Add to the chest first');
    await onBase('Enlist my shares in the war', () => progs!.base.methods.enlistWar(new BN(shares))
      .accountsPartial({ wallet: wallet!, payer: sponsor!, clan: mine!.key, member: P.member(mine!.key, wallet!), chest: P.chest(mine!.key), war: w.key, pool: P.warPool(w.key), vault: P.vault(w.key), ticket: P.warTicket(w.key, wallet!) }).rpc());
  })();
  /** Takes my ticket back before the war starts, or claims my payout after it. */
  const claimWar = (w: WarView) => guard(`claim-${w.nonce}`, async () => {
    const cfg = await progs!.base.account.config.fetch(P.config);
    const t = await progs!.base.account.warTicket.fetch(P.warTicket(w.key, wallet!));
    const pool = await progs!.base.account.warPool.fetch(P.warPool(w.key));
    await onBase(w.pool?.state === 0 ? 'Take my ticket back' : 'Claim my war payout', () => progs!.base.methods.claimWar()
      .accountsPartial({ signer: wallet!, pool: P.warPool(w.key), ticket: P.warTicket(w.key, wallet!), ticketRentPayer: t.rentPayer, vault: P.vault(w.key), walletUsdc: usdcAta(wallet!), treasury: cfg.treasury, poolRentPayer: pool.rentPayer })
      .remainingAccounts(pool.state === 0 ? [ro(w.key)] : []).rpc()); // before the war: the war says when the roster closes
  })();
  const settleWar = (w: WarView) => guard(`settlewar-${w.nonce}`, async () => {
    const cfg = await progs!.base.account.config.fetch(P.config);
    await onBase('Settle the war', () => progs!.base.methods.settleWar()
      .accountsPartial({ clanA: w.a, clanB: w.b, chestA: P.chest(w.a), chestB: P.chest(w.b), war: w.key, vault: P.vault(w.key), treasury: cfg.treasury, rentPayer: w.rentPayer, pool: P.warPool(w.key) }).rpc());
  })();

  // chest moves from the number pad: the drawer shows the program's error itself, so these throw instead of guarding
  const addToChest = async (n: number) => {
    if (!progs || !wallet || !mine) throw new Error('Sign in first');
    await onBase(`Deposit ${n} USDC to the chest`, () => progs.base.methods.depositChest(new BN(Math.round(n * USDC))).accountsPartial({ wallet, clan: mine.key, member: P.member(mine.key, wallet), chest: P.chest(mine.key), walletUsdc: usdcAta(wallet) }).rpc());
  };
  const myWorth = mine && mine.shares ? Math.floor((myShares * mine.chest) / mine.shares) : 0;
  const takeOut = async (n: number) => {
    if (!progs || !wallet || !mine) throw new Error('Sign in first');
    if (mine.openVotes > 0) throw new Error('Take-outs wait until every open vote is closed.');
    const want = Math.round(n * USDC);
    // shares are redeemed pro rata; within a cent of everything means all of them (no dust left behind)
    const shares = want >= myWorth - 10_000 ? myShares : Math.min(myShares, Math.floor((want * mine.shares) / mine.chest));
    if (shares <= 0) throw new Error('That is less than one share of the chest. Try a bigger amount.');
    await onBase(shares === myShares ? 'Cash out my shares' : `Cash out ${n} USDC of my shares`, () => progs.base.methods.withdrawChest(new BN(shares)).accountsPartial({ wallet, clan: mine.key, member: P.member(mine.key, wallet), chest: P.chest(mine.key), walletUsdc: usdcAta(wallet) }).rpc());
  };

  // a challenge that lapsed only stays on screen for the squad it still ties up and for whoever has money in it
  const activeWars = wars.filter((w) => w.status === 1 || (w.status === 0 && (declaredPhase(now, w.startTs, w.endTs).kind !== 'expired' || (!!mine && w.a.equals(mine.key)) || !!w.myTicket)));
  const readyAt = rules ? captainReadyAt(rules.since, rules.tenure) : 0;
  const pastWars = wars.filter((w) => w.status === 2).slice(0, 3);
  /** Finished or cancelled wars still holding my ticket (the crank also pays these out on its own). */
  /** What my ticket in a finished war pays; a ticket that lost everything has nothing to collect (the crank closes it). */
  const owed = (w: WarView) => (w.myTicket && w.pool && w.pool.state >= 2 ? ticketShare({ state: w.pool.state, payout: w.pool.payout[w.myTicket.side]!, enlisted: w.pool.enlisted[w.myTicket.side]!, paid: w.pool.paid[w.myTicket.side]!, tickets: w.pool.tickets[w.myTicket.side]! }, w.myTicket.amount) : 0);
  const toClaim = wars.filter((w) => owed(w) > 0);
  // the program refuses a war between two squads with one captain; scripts' squads only fight each other
  const rivals = clans.filter((c) => mine && !c.key.equals(mine.key) && !c.captain.equals(mine.captain) && c.war.equals(PublicKey.default) && isTestSquadName(c.name) === isTestSquadName(mine.name) && (!rivalQ.trim() || c.name.toLowerCase().includes(rivalQ.trim().toLowerCase()))).slice(0, 4); // four, so the length and the button stay on screen

  const openProps = props.filter((p) => (p.status === 0 || p.status === WAR_OPEN) && !did[p.key.toBase58()])
    .map((p) => (wallet && did[P.vote(p.key, wallet).toBase58()] ? { ...p, myVote: true } : p));
  const pastProps = props.filter((p) => p.status !== 0 && p.status !== WAR_OPEN && p.status !== 1).slice(0, 4);
  const nameOf = (k: PublicKey) => (wallet && k.equals(wallet) ? 'you' : names.get(k.toBase58())?.name ?? short(k.toBase58()));

  const status = chain.wallet.status;
  const loading = status === 'loading' || status === 'creating' || (status === 'in' && (!wallet || loadedFor !== loadKey));
  const level = mine ? clanLevel(mine.wins, mine.members, usd(mine.chest)) : null;
  const memberKeys = server.status === 'ready' && server.data && mine && server.data.key.equals(mine.key) ? server.data.members : null;
  const sharePct = mine && mine.shares ? (myShares / mine.shares) * 100 : 0;
  const errHere = (s: Spot) => (err && spot === s ? <ErrorLine msg={err} /> : null);
  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  // members only: signed out or squadless there's only a sign-in / discover card, so the tour waits for a squad
  useScreenTour('clan', !loading && !!mine && !proof && amt === null && !proposing && !challenging);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} contentContainerStyle={{ ...col, paddingTop: insets.top + 6, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + 40 }} keyboardShouldPersistTaps="handled">
        <TourScroll value={ts.scroller}>
        <Row style={{ gap: 10, height: 48, zIndex: 2 }}>
          <BackBtn onPress={() => (router.canGoBack() ? router.back() : router.replace('/clans' as Href))} />
          <Txt v="h2" lines={1} style={{ flex: 1 }}>{mine?.name ?? ''}</Txt>
          {warLive ? <Badge text="At war" color={C.opp} /> : null}
          <TourTarget id="clan-wallet">
          <Pressable onPress={() => (chain.wallet.status === 'out' ? chain.wallet.login?.() : setProof(true))} accessibilityRole="button" accessibilityLabel={chain.wallet.status === 'out' ? 'Sign in' : 'Wallet and transactions'}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.s2, borderRadius: 22, paddingHorizontal: 16, height: 44 }}>
            {bal === null ? null : <Image source={ART.logoUSDC} style={{ width: 20, height: 20 }} />}
            <Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{chain.wallet.status === 'out' ? 'Sign in' : bal === null ? 'Wallet' : bal.toFixed(2)}</Txt>
          </Pressable>
          </TourTarget>
        </Row>
        {err && !spot ? <ErrorLine msg={err} /> : null}
        {loadErr ? <ErrorLine msg={loadErr} /> : null}

        {loading ? (
          <View>
            <Bone w="100%" h={280} r={28} />
            <View style={{ height: 18 }} />
            <SkeletonRows n={3} square />
          </View>
        ) : status === 'setup' || status === 'error' ? (
          <Pending art={ART.stash} title="Setup required" body={chain.wallet.error ?? 'The wallet could not start on this device.'} />
        ) : status === 'out' ? (
          <>
            <Pending art={ART.clubhouse} title="Your squad’s chest" action="Sign in" primary onAction={() => chain.wallet.login?.()} />
            {publicWars.length ? <SectionHead title="Live wars" /> : null}
            {publicWars.map((w) => (
              <Pressable key={w.id} onPress={() => router.push(`/war/${w.id}` as Href)} accessibilityRole="button" style={{ minHeight: 60, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <Txt v="label" lines={1} style={{ flex: 1 }}>{w.names}</Txt><Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{usdcAmt(w.pot)}</Txt>
              </Pressable>
            ))}
            <Pressable onPress={() => router.push('/war' as Href)} accessibilityRole="button" style={{ height: 48, alignItems: 'center', justifyContent: 'center' }}><Txt v="label" color={C.brandSoft}>Watch a war</Txt></Pressable>
          </>
        ) : !mine ? (
          <Pending art={ART.clubhouse} title={wantClan ? 'Members only' : 'No squad yet'} action="Find a squad" primary onAction={() => router.push('/squads/discover' as Href)} />
        ) : (
          <>
            {/* chest hero */}
            <TourTarget id="clan-chest">
              <View style={{ alignItems: 'center' }}>
                <View style={{ height: desk ? 230 : 190, justifyContent: 'center' }}><ClayLoop name="stash" size={desk ? 380 : 310} /></View>
                <Money value={usd(mine.chest)} size={desk ? 92 : 72} />
                <Txt v="label" color={usd(mine.score) > 0.004 ? C.up : usd(mine.score) < -0.004 ? C.down : C.muted} style={{ fontVariant: ['tabular-nums'] }}>Score {fmtSquadScore(usd(mine.score))}</Txt>
              </View>
              <View style={{ marginTop: 20 }}>
                <Facts size={24} items={[
                  { k: 'Your share', v: `${sharePct.toFixed(sharePct > 0 && sharePct < 1 ? 1 : 0)}%` },
                  { k: 'Worth', v: fmtUsd(usd(myWorth)) },
                  { k: 'You put in', v: fmtUsd(usd(myDeposit)) },
                ]} />
              </View>
              <Row style={{ gap: 10, marginTop: 18 }}>
                <BigBtn title="Add" disabled={!!busy} onPress={() => { setErr(undefined); void gate.ensure().then((ok) => ok && setAmt('add')); }} />
                <BigBtn title="Take out" bg={C.s2} fg={C.ink} disabled={!!busy || mine.openVotes > 0 || myShares === 0} onPress={() => { setErr(undefined); setAmt('out'); }} />
              </Row>
              {myShares === 0 || mine.openVotes > 0 ? <Txt v="small" style={{ marginTop: 10, textAlign: 'center' }}>{myShares === 0 ? 'Add money to vote' : 'Take-outs open after the vote'}</Txt> : null}
              {errHere('chest')}
            </TourTarget>

            {/* trades */}
            <SectionHead title="Squad trades"
              right={<TourTarget id="clan-propose"><HeadAction label="Suggest one" disabled={!!busy || !!cantSuggest} onPress={() => { setErr(undefined); setProposing(true); }} /></TourTarget>} />
            {cantSuggest && (warLive || myShares > 0) ? <Txt v="small" style={{ marginBottom: 10 }}>{cantSuggest}</Txt> : null}
            {errHere('trades')}
            {openProps.map((p) => {
              const left = Math.max(0, Math.ceil(p.deadline - now));
              // a war trade: weighted by tickets, and "passed" only when execute_proposal would take it now (ticket majority,
              // two different yes voters once two or more are enlisted, before its deadline and the war's last call, within
              // the side's book limits: src/chain/war-rules.ts); otherwise the card says what is missing
              const war = p.status === WAR_OPEN;
              const weight = war ? myWar?.pool?.enlisted[warSide] ?? 0 : mine.shares;
              const canFire = war ? !!myWar?.myTicket : captain;
              const st = war && myWar ? warTradeState({
                now, deadline: p.deadline, endTs: myWar.endTs, duration: myWar.duration, yes: p.yes, sideEnlisted: weight,
                sideHolders: myWar.pool?.tickets[warSide] ?? 0, yesVoters: p.yesVoters, coin: p.coin, dir: p.side, lev: p.lev, sizeBps: p.sizeBps,
                capital: warMoney, open: positions.filter((x) => x.open).map((x) => ({ coin: x.coin, side: x.side, lev: x.lev, notional: x.notional })),
              }) : null;
              const passed = war ? st?.kind === 'ready' : p.yes > p.no && (left === 0 || p.yes * 2 > mine.shares);
              const failed = (left === 0 && p.yes <= p.no) || now > p.deadline + 3600 || (war && left === 0);
              const warNote = st && !failed ? warTradeLine(st) : null;
              const votable = left > 0 && (!st || (st.kind !== 'last-call' && st.kind !== 'expired'));
              const sym = COIN_SYMBOLS[p.coin] ?? '…';
              return (
                <TradeCard key={p.key.toBase58()} sym={sym} side={p.side} lev={p.lev} sizePct={p.sizeBps / 100} notional={usd(((war ? warMoney : mine.chest) * p.sizeBps) / 10_000)}
                  of={war ? 'squad money' : undefined} proposer={names.get(p.proposer.toBase58())} proposerKey={p.proposer.toBase58()} proposerName={nameOf(p.proposer)}
                  yes={weight ? p.yes / weight : 0} no={weight ? p.no / weight : 0} left={left}>
                  {!p.myVote && votable ? (
                    <Row style={{ gap: 8 }}>
                      <Btn title={busy === `vote-${p.id}` ? 'Voting…' : 'Back it'} kind="long" h={54} style={{ flex: 1 }} disabled={!!busy || (war ? !myWar?.myTicket : myShares === 0)} onPress={() => at('trades', () => vote(p, true))} />
                      <Btn title="Fade it" kind="short" h={54} style={{ flex: 1 }} disabled={!!busy || (war ? !myWar?.myTicket : myShares === 0)} onPress={() => at('trades', () => vote(p, false))} />
                    </Row>
                  ) : null}
                  {warNote ? <Txt v="small" color={st?.kind === 'voting' ? C.muted : GOLD} style={{ ...FONT.semi, textAlign: 'center' }}>{warNote}</Txt> : null}
                  {war && !myWar?.myTicket && !p.myVote && votable ? <Txt v="small" style={{ textAlign: 'center' }}>Only enlisted members vote</Txt> : null}
                  {!war && myShares === 0 && !p.myVote && left > 0 ? <Txt v="small" style={{ textAlign: 'center' }}>Add money to vote</Txt> : null}
                  {p.myVote ? <Txt v="small" color={C.brandSoft} style={{ ...FONT.semi }}>✓ You voted</Txt> : null}
                  {passed && canFire && !failed ? <Btn title={busy === `exec-${p.id}` ? 'Placing…' : 'Passed. Place it'} h={54} disabled={!!busy} onPress={() => at('trades', () => execute(p))} /> : null}
                  {passed && !canFire && !failed ? <Txt v="small" color={C.up} style={{ ...FONT.semi }}>{war ? 'Passed. An enlisted member places it.' : 'Passed. The captain places it.'}</Txt> : null}
                  {passed && !failed && !war && memberKeys ? <LiteCopyButton squad={mine.key.toBase58()} members={memberKeys.map((k) => k.toBase58())} side={p.side === 1 ? 'long' : 'short'} sym={sym} signer={chain.wallet.signer} calls={lite.calls} onDone={() => void lite.refresh()} /> : null}
                  {failed ? <Btn title={p.yes > p.no ? 'Expired. Clear it' : 'Voted down. Clear it'} kind="ghost" h={50} disabled={!!busy} onPress={() => at('trades', () => reject(p))} /> : null}
                </TradeCard>
              );
            })}

            <LiteSquadCalls calls={lite.calls} err={lite.err} signer={chain.wallet.signer} onChange={() => void lite.refresh()} />

            {positions.length ? (
              <>
                <SectionHead title={positions.some((p) => p.open) ? 'Open trades' : 'Past trades'} />
                {positions.slice(0, 8).map((p) => {
                  const px = prices[p.coin] ?? null;
                  // a war trade's entry is 0 until the crank prices it from the next push (round 5, R5-1)
                  const live = p.open && px && p.entry > 0 ? (p.notional * pnlBps(p.entry, px, p.side, p.lev)) / 10_000 : p.open ? 0 : p.pnl;
                  return (
                    <PositionCard key={p.key.toBase58()} sym={COIN_SYMBOLS[p.coin] ?? '…'} side={p.side} lev={p.lev} notional={usd(p.notional)} entry={p.entry} now={p.open ? px : p.exit} open={p.open} missed={missedEntry(p, now)} pnl={usd(Math.round(live))}
                      action={p.open && captain && !did[p.key.toBase58()] && (!warLocked || myWar?.status === 0) ? <Btn title={busy === `close-${p.id}` ? 'Closing…' : 'Close now'} kind="ghost" h={50} disabled={!!busy} onPress={() => at('trades', () => closePos(p))} /> : undefined} />
                  );
                })}
              </>
            ) : null}
            {pastProps.length ? (
              <Row style={{ gap: 16, flexWrap: 'wrap', marginTop: 10 }}>
                {pastProps.map((p) => <Txt key={p.key.toBase58()} v="small">{p.side === 1 ? '▲' : '▼'} {COIN_SYMBOLS[p.coin] ?? '…'} voted down</Txt>)}
              </Row>
            ) : null}

            {/* squad war */}
            {activeWars.length || captain ? <SectionHead title="War" /> : null}
            {errHere('war')}
            {activeWars.map((w, wi) => {
              const weA = w.a.equals(mine.key);
              const A = byKey(w.a); const B = byKey(w.b);
              const us = weA ? A : B; const them = weA ? B : A;
              const left = Math.max(0, Math.ceil(w.endTs - now));
              // war trades close at the bell, so both live scores count the open ones at the price now
              const openPnl = (ts: Pick<PosView, 'coin' | 'side' | 'lev' | 'notional' | 'entry'>[]) => ts.reduce((sum, t) => sum + tradePnl(t, prices[t.coin]), 0);
              const rUs = us ? returnNow(us.score - (weA ? w.baseA : w.baseB), openPnl(positions.filter((p) => p.open)), weA ? w.chestA : w.chestB) : 0;
              const rThem = them ? returnNow(them.score - (weA ? w.baseB : w.baseA), openPnl(rivalOpen), weA ? w.chestB : w.chestA) : 0;
              const themName = them?.name ?? short((weA ? w.b : w.a).toBase58());
              const live = w.status === 1;
              const phase = live ? null : declaredPhase(now, w.startTs, w.endTs);
              const when = !phase || phase.kind === 'expired' ? null
                : phase.kind === 'enlist' ? `Enlisting closes in ${fmtLeft(phase.secs)}`
                : phase.kind === 'roster' ? `Can start in ${fmtLeft(phase.secs)}`
                : `${weA ? `${themName} has` : captain ? 'You have' : 'Your captain has'} ${fmtLeft(phase.secs)} to start it`;
              const block = phase?.kind === 'accept' ? acceptBlock({
                now, readyAt: weA ? 0 : readyAt, enlisted: [w.pool?.enlisted[0] ?? 0, w.pool?.enlisted[1] ?? 0], otherWar: !weA && warLocked, openTrades: (A?.positionsOpen ?? 0) + (B?.positionsOpen ?? 0),
              }) : null;
              return (
                <TourTarget key={w.key.toBase58()} id={wi === 0 ? 'clan-war' : `clan-war-${wi}`} style={{ marginBottom: 10 }}>
                <Animated.View entering={FadeInDown.springify()}>
                  <View style={{ alignItems: 'center', marginBottom: 16 }}>
                    <Text style={{ ...FONT.bold, fontSize: live ? 72 : 26, lineHeight: live ? 78 : 32, letterSpacing: live ? -3 : -0.9, color: C.ink, textAlign: 'center', fontVariant: ['tabular-nums'] }}>{phase ? (phase.kind === 'expired' ? 'Never started' : weA ? `Waiting for ${themName}` : `${themName} wants a war`) : left ? fmtLeft(left) : 'Bell!'}</Text>
                    <Txt v="label" color={GOLD} style={{ fontVariant: ['tabular-nums'] }}>{live ? `${fmtUsd(usd(w.stake * 2))} pot` : `Up to ${fmtUsd(usd(w.stake))} a side`}</Txt>
                    {when ? <Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{when}</Txt> : null}
                    {!live ? <Txt v="small" style={{ fontVariant: ['tabular-nums'] }}>In: {fmtUsd(usd(w.pool?.enlisted[weA ? 0 : 1] ?? 0))} us, {fmtUsd(usd(w.pool?.enlisted[weA ? 1 : 0] ?? 0))} them</Txt> : null}
                    {w.myTicket ? <Txt v="label" color={C.brandSoft} style={{ fontVariant: ['tabular-nums'] }}>You’re in with {fmtUsd(usd(w.myTicket.amount))}</Txt> : null}
                  </View>
                  <SquadVersus us={us?.crest ?? null} them={them?.crest ?? null} usName={us?.name ?? 'Us'} themName={themName}
                    usScore={live ? pctTxt(rUs) : undefined} themScore={live ? pctTxt(rThem) : undefined} />
                  {/* round 5 (R5-2): who holds each side's tickets, read-only (a war trade needs two of a side's members) */}
                  {w.holders.length ? (
                    <Row style={{ marginTop: 14, gap: 10, alignItems: 'flex-start' }}>
                      {[weA ? 0 : 1, weA ? 1 : 0].map((side, k) => {
                        const total = w.pool?.enlisted[side] ?? 0;
                        const rows = w.holders.filter((h) => h.side === side);
                        return (
                          <View key={side} style={{ flex: 1, minWidth: 0, gap: 4 }}>
                            <Txt v="small">{k === 0 ? 'Our fighters' : 'Their fighters'}</Txt>
                            {rows.length ? rows.slice(0, 6).map((h) => (
                              <Row key={h.wallet.toBase58()} style={{ gap: 6, justifyContent: 'space-between' }}>
                                <Txt v="label" lines={1} style={{ flex: 1, minWidth: 0 }}>{nameOf(h.wallet)}</Txt>
                                <Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{total ? `${Math.round((h.amount * 100) / total)}%` : '—'}</Txt>
                              </Row>
                            )) : <Txt v="small" style={{ fontSize: 13 }}>None yet</Txt>}
                            {rows.length > 6 ? <Txt v="small" style={{ fontSize: 13 }}>+{rows.length - 6} more</Txt> : null}
                          </View>
                        );
                      })}
                    </Row>
                  ) : null}
                  <View style={{ marginTop: 14 }}>
                    {phase ? (
                      <>
                        {phase.kind === 'enlist' && !w.myTicket ? <Txt v="small" style={{ textAlign: 'center' }}>{myShares === 0 ? 'Add to the chest, then enlist.' : 'Only members who enlist put money in.'}</Txt> : null}
                        {phase.kind === 'roster' && !w.myTicket ? <Txt v="small" style={{ textAlign: 'center' }}>Enlisting is over.</Txt> : null}
                        {w.pool?.state !== 0 ? null
                          : w.myTicket ? (phase.kind === 'enlist' || phase.kind === 'roster'
                            ? <Btn title={busy === `claim-${w.nonce}` ? 'Taking back…' : 'Pull out'} kind="ghost" h={54} style={{ marginTop: 12 }} disabled={!!busy} onPress={() => at('war', () => claimWar(w))} /> : null)
                          : phase.kind === 'enlist' ? <Btn title={busy === `enlist-${w.nonce}` ? 'Enlisting…' : 'Enlist'} h={58} style={{ marginTop: 12 }} disabled={!!busy || myShares === 0} onPress={() => at('war', () => enlistWar(w))} /> : null}
                        {phase.kind === 'expired' ? <Btn title={busy === `cancelwar-${w.nonce}` ? 'Clearing…' : 'Clear it'} h={54} style={{ marginTop: 10 }} disabled={!!busy} onPress={() => at('war', () => cancelWar(w))} />
                          : captain && weA ? <Btn title={busy === `cancelwar-${w.nonce}` ? 'Withdrawing…' : 'Call it off'} kind="ghost" h={54} style={{ marginTop: 10 }} disabled={!!busy} onPress={() => at('war', () => cancelWar(w))} />
                          : captain && phase.kind === 'accept' ? <View style={{ marginTop: 12 }}><BigGo title={busy === `accept-${w.nonce}` ? 'Starting…' : `Start for ${fmtUsd(usd(Math.min(w.stake, w.pool?.enlisted[0] ?? 0, w.pool?.enlisted[1] ?? 0)))} a side`} disabled={!!busy || !!block} onPress={() => at('war', () => acceptWar(w))} /></View>
                          : null}
                        {block ? <Txt v="small" style={{ textAlign: 'center', marginTop: 6 }}>{block}</Txt> : null}
                      </>
                    ) : left === 0 ? (A && B && (A.positionsOpen > 0 || B.positionsOpen > 0)
                      ? <Txt v="small" color={C.opp} style={{ textAlign: 'center' }}>Pricing the last trades…</Txt>
                      : <BigGo title={busy === `settlewar-${w.nonce}` ? 'Settling…' : 'Settle the war'} color={C.ink} fg="#000" disabled={!!busy} onPress={() => at('war', () => settleWar(w))} />)
                      : null}
                  </View>
                </Animated.View>
                </TourTarget>
              );
            })}
            {toClaim.map((w) => (
              <Btn key={`claim-${w.key.toBase58()}`} title={busy === `claim-${w.nonce}` ? 'Collecting…' : `Collect ${fmtUsd(usd(owed(w)))}`} h={58}
                style={{ marginBottom: 14 }} disabled={!!busy} onPress={() => at('war', () => claimWar(w))} />
            ))}
            {/* a stranger's challenge never stops this squad from calling its own war: only its own declaration or a live war does */}
            {!warLocked ? (
              <TourTarget id="clan-nowar">
                {captain && now < readyAt ? <Txt v="label" color={C.muted} style={{ textAlign: 'center', paddingVertical: 14, fontVariant: ['tabular-nums'] }}>New captains can call a war in {fmtLeft(readyAt - now)}</Txt>
                  : captain ? <Poster w={Math.min(desk ? 420 : 900, colW - 2 * S.gutter)} h={210} size={0.46} bg="#FF7A3D" art={ART.tileWar} title="Challenge a squad" chip={`Up to ${fmtUsd(WAR_STAKE_USDC)} a side`} onPress={() => { setErr(undefined); setChallenging(true); }} /> : null}
              </TourTarget>
            ) : null}
            {pastWars.length ? (
              <View style={{ marginTop: 8 }}>
                {pastWars.map((w) => {
                  const weA = w.a.equals(mine.key);
                  const won = (w.winner === 1 && weA) || (w.winner === 2 && !weA);
                  const them = byKey(weA ? w.b : w.a);
                  return <PastWar key={w.key.toBase58()} result={w.winner === 3 ? 'tied' : won ? 'won' : 'lost'} rival={them?.name ?? 'rival'} us={pctTxt(w.returnBps[weA ? 0 : 1])} them={pctTxt(w.returnBps[weA ? 1 : 0])} />;
                })}
              </View>
            ) : null}

            {/* members */}
            <SectionHead title={`${mine.members} ${mine.members === 1 ? 'member' : 'members'}`} />
            {memberKeys ? (
              <TourTarget id="clan-members">
              <MemberRow members={[...memberKeys].sort((a, b) => Number(mine.captain.equals(b)) - Number(mine.captain.equals(a))).map((k) => ({
                key: k.toBase58(), p: names.get(k.toBase58()), name: names.get(k.toBase58())?.name ?? short(k.toBase58()), captain: mine.captain.equals(k), me: !!wallet && k.equals(wallet),
              }))} />
              </TourTarget>
            ) : server.status === 'error' ? <ErrorLine msg={server.error} onRetry={server.reload} /> : (
              <Row style={{ gap: 12 }}>{[0, 1, 2, 3].map((i) => <Bone key={i} w={54} h={54} r={27} />)}</Row>
            )}

            {/* quiet destructive row */}
            {!captain ? (
              <View style={{ marginTop: 30 }}>
                <Pressable accessibilityRole="button" onPress={() => at('leave', leave)} disabled={!!busy || myShares > 0} style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, opacity: myShares > 0 ? 0.5 : pressed ? 0.7 : 1 })}>
                  <Txt v="label" color={C.down}>{busy === 'leave' ? 'Leaving…' : `Leave ${mine.name}`}</Txt>
                  {myShares > 0 ? <Txt v="small">Take out your share first</Txt> : null}
                </Pressable>
                {errHere('leave')}
              </View>
            ) : null}
          </>
        )}
        </TourScroll>
      </ScrollView>

      {/* wallet and on-chain proof */}
      <Sheet open={proof} onClose={() => setProof(false)} title="Wallet">
        <WalletCard chain={chain} need={5} />
        {mine ? <Txt v="small" style={{ marginTop: 10 }}>Squad {short(mine.key.toBase58())} · {NET.label}</Txt> : null}
        <TxStrip txs={txs} />
      </Sheet>

      {/* chest number pads */}
      <AmountSheet open={amt === 'add'} onClose={() => setAmt(null)} title="Add to the chest" sub={`From your wallet · ${(bal ?? 0).toFixed(2)} USDC`} max={bal ?? 0} presets={[5, 10, 25]}
        art={<Image source={ART.stash} style={{ width: 92, height: 92 }} contentFit="contain" />}
        confirm={(n) => `Add $${n.toFixed(2)}`} success="Added to the chest" 
        onConfirm={addToChest} />
      <AmountSheet open={amt === 'out'} onClose={() => setAmt(null)} title="Take out" sub={`To your wallet · your share is worth ${fmtUsd(usd(myWorth))}`} max={usd(myWorth)} presets={[5, 10]}
        confirm={(n) => `Take out $${n.toFixed(2)}`} success="Back in your wallet"
        onConfirm={takeOut} />

      {/* propose a trade */}
      <Sheet open={proposing} onClose={() => setProposing(false)} title="Suggest a trade">
        <Row style={{ gap: 8 }}>
          {(['0', '1', '2'] as const).map((k) => <CoinTile key={k} sym={COIN_SYMBOLS[+k]} price={prices[+k] ?? null} on={coin === k} onPress={() => setCoin(k)} />)}
        </Row>
        <View style={{ marginTop: 18 }}><DirPick dir={dir} onChange={setDir} /></View>
        <Txt v="label" color={C.muted} style={{ marginTop: 18, marginBottom: 8 }}>{warLive ? 'Of the squad’s money' : 'Of the chest'}</Txt>
        {mine ? <Pills items={SIZES.map((s) => ({ key: s.key, label: s.label, sub: fmtUsd(usd((tradeMoney * +s.key) / 10_000)) }))} value={size} onChange={setSize} /> : null}
        <Txt v="label" color={C.muted} style={{ marginTop: 18, marginBottom: 8 }}>Leverage</Txt>
        <Pills items={LEVS.map((l) => ({ key: l.key, label: l.label }))} value={lev} onChange={setLev} />
        {err && spot === 'trades' ? <ErrorLine msg={err} /> : null}
        <View style={{ marginTop: 16 }}>
          <BigGo title={busy === 'propose' ? 'Calling…' : `Put ${dir === 1 ? 'long' : 'short'} ${COIN_SYMBOLS[+coin]} ${lev}× to a vote`} color={dir === 1 ? C.up : C.down} fg={dir === 1 ? '#04120A' : '#1F0402'}
            disabled={!!busy || !mine || !!cantSuggest} onPress={() => at('trades', propose)} />
        </View>
        <Txt v="small" style={{ textAlign: 'center', marginTop: 10 }}>{cantSuggest ?? (warLive ? `Enlisted members vote for ${voteFor} s.${(myWar?.pool?.tickets[warSide] ?? 0) > 1 ? ' Two must back it.' : ''}` : `The squad votes for ${voteFor} s. The captain places it.`)}</Txt>
        {/* the program scores a squad trade (Clan.score_pnl); no money moves in or out of the chest */}
        <Txt v="small" style={{ textAlign: 'center', marginTop: 4 }}>Trades move the score, not the money.</Txt>
      </Sheet>

      {/* challenge a rival squad */}
      <Sheet open={challenging} onClose={() => setChallenging(false)} title="Challenge a squad">
        <SearchBar value={rivalQ} onChange={setRivalQ} placeholder="Find a rival squad" />
        <View style={{ marginTop: 10 }}>
          {rivals.length ? rivals.map((c) => (
            <RivalRow key={c.key.toBase58()} crest={c.crest} name={c.name} on={rival === c.name} onPress={() => setRival(c.name)}
              line={`${c.members} member${c.members === 1 ? '' : 's'} · ${fmtUsd(usd(c.chest))} chest`} />
          )) : <Txt v="small" style={{ textAlign: 'center', paddingVertical: 14 }}>{rivalQ ? 'No free squad by that name' : 'No rivals free yet'}</Txt>}
        </View>
        <Txt v="label" color={C.muted} style={{ marginTop: 14, marginBottom: 8 }}>How long</Txt>
        <Pills items={WAR_LENGTHS.map((l) => ({ key: l.key, label: l.label }))} value={warLen} onChange={setWarLen} />
        {err && spot === 'war' ? <ErrorLine msg={err} /> : null}
        <View style={{ marginTop: 16 }}>
          <Txt v="small" style={{ textAlign: 'center', marginBottom: 12 }}>Members who enlist put in up to {fmtUsd(WAR_STAKE_USDC)} a side.</Txt>
          {rules && rules.notice >= 60 ? <Txt v="small" style={{ textAlign: 'center', marginBottom: 12, marginTop: -6 }}>It can start {fmtSpan(rules.notice)} after you call it.</Txt> : null}
          <BigGo title={busy === 'declare' ? 'Sending…' : rival ? `Challenge ${rival}` : 'Pick a rival'} disabled={!!busy || !rival || !mine} onPress={() => at('war', declare)} />
        </View>
      </Sheet>
    </View>
  );
}
