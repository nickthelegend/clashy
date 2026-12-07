// MIT · Copyright (c) 2026 Nivesh Gajengi
// Under the heavy lock, with the freshly exported Expo web app served on localhost.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const catalog = JSON.parse(fs.readFileSync(new URL('../../docs/proof/game-perps.json', import.meta.url))).games;
const output = fileURLToPath(new URL('../../docs/judge/stills/', import.meta.url));
fs.mkdirSync(output, { recursive: true });
const signed = process.env.CLASHY_SIGNED_STILLS === '1';
const origin = signed ? 'http://127.0.0.1:18964' : 'https://play.clashy.fun';
const localBuild = 'http://127.0.0.1:18964';
const browser = signed ? null : await chromium.launch({ channel: 'chrome', headless: true });
const screens = { home: '/', play: '/arena', chats: '/chats', squads: '/clans', you: '/profile', duel: '/onchain', royale: '/onchain-royale', 'squad-war': '/onchain-clan', settings: '/settings', onboarding: '/welcome' };
// CLASHY_CAPTURE_VIDEO=<dir>: also film each game's round (Chrome's own screencast) at 2x, with normal motion, for the demo film.
const videoDir = process.env.CLASHY_CAPTURE_VIDEO;
const options = { viewport: { width: 390, height: 844 }, deviceScaleFactor: videoDir ? 2 : 1, reducedMotion: videoDir ? 'no-preference' : 'reduce' };
if (signed && !process.env.CLASHY_CAPTURE_PROFILE) throw new Error('Choose a temporary Chrome profile for the local device wallet');
const context = signed
  ? await chromium.launchPersistentContext(process.env.CLASHY_CAPTURE_PROFILE, { channel: 'chrome', headless: true, ...options })
  : await browser.newContext(options);
// Serve only our exported frontend under its configured web origin. The deployed relay
// allows this origin. All API, price and chain requests go directly to their real servers.
if (!signed) await context.route(origin + '/**', async route => {
  const req = route.request(), url = new URL(req.url());
  const local = url.pathname === '/welcome' || url.pathname.startsWith('/_expo/') ||
    url.pathname.startsWith('/assets/') || url.pathname === '/favicon.ico';
  if (req.method() !== 'GET' || !local) return route.continue();
  const response = await context.request.get(localBuild + url.pathname + url.search);
  try { await route.fulfill({ response }); } finally { await response.dispose(); }
});
const page = await context.newPage();
if (signed) page.on('response', async response => {
  const url = new URL(response.url());
  if (url.hostname !== '127.0.0.1' || url.pathname !== '/game-leg') return;
  const action = url.searchParams.get('action');
  const data = await response.json().catch(() => ({}));
  if (action !== 'mark' || data.lots !== '0')
    console.log('Venue readback', url.searchParams.get('symbol'), action, response.status(), data.lots ?? '', data.mark ?? '');
});
page.setDefaultTimeout(4000);
let film = null;
const cdp = videoDir ? await context.newCDPSession(page) : null;
if (cdp) cdp.on('Page.screencastFrame', f => {
  if (film) fs.writeFileSync(path.join(film.dir, Date.now() + '.jpg'), Buffer.from(f.data, 'base64'));
  cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
async function filmStart(id) {
  if (!cdp) return;
  const dir = path.join(videoDir, id + '.frames');
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  film = { id, dir };
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: 780, maxHeight: 1688, everyNthFrame: 1 });
}
async function filmStop() {
  if (!cdp || !film) return;
  const { id, dir } = film; film = null;
  await cdp.send('Page.stopScreencast').catch(() => {});
  const end = Date.now();
  const frames = fs.readdirSync(dir).filter(x => x.endsWith('.jpg')).map(x => Number(x.slice(0, -4))).sort((a, b) => a - b);
  if (!frames.length) return;
  const lines = frames.flatMap((t, i) => [`file '${t}.jpg'`, `duration ${(((frames[i + 1] ?? end) - t) / 1000).toFixed(3)}`]);
  lines.push(`file '${frames.at(-1)}.jpg'`);
  fs.writeFileSync(path.join(dir, 'list.txt'), lines.join('\n') + '\n');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-vf', 'fps=30,scale=780:1688:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-crf', '17', '-preset', 'medium', path.join(videoDir, id + '.mp4')]);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('filmed', id, frames.length, 'frames');
}
const nap = ms => new Promise(ok => setTimeout(ok, ms));
const tourSkip = page.getByRole('button', {name:/^(Skip the tour|Got it)$/}).last();
await page.addLocatorHandler(tourSkip, () => tourSkip.evaluate(button => button.click()));
async function dismiss() {
  if (page.url().endsWith('/welcome')) return;
  await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button,[role=button]'));
    buttons.findLast(b => b.getClientRects().length && /^(Skip the tour|Skip|Look around|Got it)$/.test(b.getAttribute('aria-label') || b.textContent?.trim()))?.click();
  });
}
async function navigate(route) {
  // A same-document history navigation exercises the real Expo Router. Preserve the guest's real paper book.
  await page.evaluate(route => { history.pushState(null, '', route); dispatchEvent(new PopStateEvent('popstate')); }, route);
  await page.waitForFunction(route => location.pathname === route, route);
  await nap(1100);
  await dismiss();
}
async function clearTips() {
  if (page.url().endsWith('/welcome')) return;
  await nap(1200);
  for (let i=0; i<30; i++) {
    await dismiss();
    await nap(200);
    const showing = await page.evaluate(() => {
      // The app's tour is the full-viewport overlay at z-index 1000. Its card can
      // appear after the dim layer while it measures its target.
      let node = document.elementFromPoint(4, 4);
      while (node) {
        if (getComputedStyle(node).zIndex === '1000' && node.getBoundingClientRect().width >= innerWidth-2) return true;
        node = node.parentElement;
      }
      return false;
    });
    if (!showing) return;
  }
  throw new Error('Screen tour still covers the judging view');
}
const staging = signed ? fs.mkdtempSync(path.join(os.tmpdir(), 'clashy-signed-')) : output;
const signedIndex = path.join(output, '../signed-local.json');
function publishSigned(id, moments, outcome, detail, errorMoment, livePositions) {
  const index = fs.existsSync(signedIndex) ? JSON.parse(fs.readFileSync(signedIndex, 'utf8')) : {};
  const wallet = process.env.CLASHY_CAPTURE_WALLET;
  const dir = process.env.PHOENIX_FORK_DIR;
  const fork = dir ? JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')) : undefined;
  if (fork && (fork.captureOwner !== wallet || !Number.isSafeInteger(fork.slot) || fork.slot <= 0)) throw new Error('Signed still differs from its fork wallet or snapshot');
  if (outcome === 'order-error' && detail?.includes('Venue unavailable on the Phoenix fork')) outcome = 'venue-unavailable';
  if (outcome === 'order-error' && /below one (?:base |Phoenix )?.*lot/i.test(detail)) outcome = 'below-one-lot';
  index[id] = { capturedAt: new Date().toISOString(), wallet, forkedFromSlot: fork?.slot, outcome, detail, errorMoment, livePositions, files: {},
    ...(process.env.CLASHY_CAPTURE_MAKER ? { liquidity: 'fork-only maker: the fork house trader quoted the cloned mark on every captured market (chain/scripts/phoenix-fork/capture-maker.ts), because mainnet makers do not refresh quotes on a fork' } : {}) };
  for (const moment of moments) {
    const name = id + '-' + moment + '.png';
    const bytes = fs.readFileSync(path.join(staging, name));
    fs.writeFileSync(path.join(output, name), bytes);
    index[id].files[moment] = createHash('sha256').update(bytes).digest('hex');
  }
  fs.writeFileSync(signedIndex, JSON.stringify(index, null, 2) + '\n');
}
async function shot(name) {
  const dest = path.join(staging, name + '.png');
  await page.screenshot({ path: dest, timeout: 15000, animations: 'allow' });
  execFileSync('pngquant', ['--speed','10','--force','--output',dest,'--',dest]);
}
const role = ':is(button,[role=button],[tabindex="0"]):not([aria-disabled=true]):not([disabled])';
const skipLabel = ':not([aria-label*="Roll"]):not([aria-label*="board"]):not([aria-label*="Board"]):not([aria-label*="stake" i])';
async function finishSignedRound(game, live, done) {
  const timeout = (Math.max(120, game.secs) + 60) * 1000;
  if (game.engine !== 'tower' && game.engine !== 'streak') {
    await done.waitFor({timeout});
    return;
  }
  // A cleared floor or a correct call leaves the clock stopped until the player acts.
  const cash = live.getByRole('button', {name:/^cash out /i});
  const next = live.getByText('UP', {exact:true});
  const choice = game.engine === 'streak' ? cash.or(next) : cash;
  const deadline = Date.now() + timeout;
  while (!await done.count()) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('The interactive round has not settled');
    await done.or(choice).first().waitFor({timeout:remaining});
    if (await done.count()) return;
    if (await cash.isVisible()) await cash.click();
    else await next.click(); // Replay a flat call or advance the gauntlet.
  }
}

async function start(game, play = 0) {
  const pick = page.getByTestId('g-pick'), go = page.getByTestId('g-go');
  const choices = pick.locator(role + skipLabel);
  const choose = async (i = 0) => choices.nth(i).click({timeout:2500});
  switch (game.engine) {
    case 'updown': if (game.settings.roll === false) await choose(); break;
    case 'streak': if (game.settings.mode === 'choose') await choose(); break;
    case 'bracket': {
      // Every match row has "vs" as a direct child and both currently available players as buttons.
      const vs = pick.getByText('vs', {exact:true});
      for (let i=0; i<await vs.count(); i++) await vs.nth(i).locator('..').getByRole('button').first().click();
      break;
    }
    case 'draft': case 'podium': {
      const count = Number(game.settings?.k ?? game.settings?.n ?? 3);
      const chosen = new Set();
      for (let i=0; i<Math.max(2*count,12); i++) {
        if (await go.locator(role).count()) break;
        const labels = await pick.locator(role + '[aria-label]' + skipLabel).evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label')));
        const next = labels.find(label => label && !chosen.has(label));
        if (next) {
          await pick.getByRole('button', {name:next, exact:true}).first().click({timeout:2500});
          chosen.add(next);
        }
        await nap(game.engine === 'draft' ? 650 : 50);
      }
      break;
    }
    case 'tower': await choose(); if (game.settings.mode !== 'hard') await choose(1); break;
    case 'picks': {
      const more = pick.getByRole('button', {name:'MORE',exact:true});
      for (let i=0; i<Number(game.settings?.min ?? 2); i++) await more.nth(i).click();
      break;
    }
    case 'drawline': {
      const svg = pick.locator('svg').first(); await svg.scrollIntoViewIfNeeded(); const b = await svg.boundingBox();
      await page.mouse.move(b.x+b.width*.34,b.y+b.height*.5); await page.mouse.down();
      await page.mouse.move(b.x+b.width*.65,b.y+b.height*.35,{steps:16});
      await page.mouse.move(b.x+b.width*.98,b.y+b.height*.54,{steps:20}); await page.mouse.up(); break;
    }
    case 'touch': case 'timer': case 'path': case 'roulette': case 'race': case 'elim': await choose(); break;
    case 'compare': case 'capguess': case 'mines': case 'whochart':
      await choose(play % Math.max(1, await choices.count())); return;
    case 'rewind': if (game.settings.mode === 'dir') { await choose(play % 2); return; } break;
  }
  const button = game.engine === 'picks' ? go.locator(role).last() : go.locator(role).first();
  await button.click({timeout:3000});
}

try {
  await page.goto(origin + '/welcome', {waitUntil:'domcontentloaded'});
  await page.getByText('Next', {exact:true}).first().waitFor({timeout:45000});
  if (signed) {
    await navigate('/wallet');
    await page.getByText('Receive', {exact:true}).first().click();
    const address = await page.getByText(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/).first().innerText();
    if (process.env.CLASHY_CAPTURE_WALLET && process.env.CLASHY_CAPTURE_WALLET !== address) throw new Error('Wrong local device wallet');
    if (process.argv.includes('--fund-wallet')) {
      const { Connection, PublicKey } = await import('@solana/web3.js');
      const { getAssociatedTokenAddressSync } = await import('@solana/spl-token');
      const desk = new Connection('http://127.0.0.1:8999', 'confirmed');
      if (await desk.getGenesisHash() === '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d') throw new Error('Local desk required');
      const owner = new PublicKey(address);
      const program = new PublicKey(JSON.parse(fs.readFileSync(new URL('../../app/src/chain/idl.json', import.meta.url))).address);
      const profile = PublicKey.findProgramAddressSync([Buffer.from('profile'), owner.toBuffer()], program)[0];
      if (!await desk.getAccountInfo(profile)) {
        await page.goto(origin + '/welcome');
        await page.getByText('Skip', {exact:true}).first().click({timeout:20000});
        const handle = 'film_' + address.slice(0, 10).toLowerCase();
        await page.getByPlaceholder('your_name').fill(handle, {timeout:20000});
        await page.getByText('Join as @' + handle, {exact:true}).click({timeout:20000});
        await page.waitForURL(origin + '/', {timeout:60000});
        if (!await desk.getAccountInfo(profile)) throw new Error('Desk profile creation unconfirmed');
      }
      await page.goto(origin + '/wallet');
      const account = getAssociatedTokenAddressSync(new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), owner);
      const balance = async () => Number((await desk.getTokenAccountBalance(account)).value.amount);
      if (!await desk.getAccountInfo(account) || await balance() < 10_000_000) {
        await page.getByText('Test USDC', {exact:true}).click({timeout:20000});
        for (let i=0; i<30; i++) {
          if (await desk.getAccountInfo(account) && await balance() >= 10_000_000) break;
          await nap(1000);
        }
        if (await balance() < 10_000_000) throw new Error('Local USDC faucet deposit unconfirmed');
      }
      await page.getByText('Prepare fork trader', {exact:true}).click();
      await page.getByText('Fork trader funded', {exact:true}).waitFor({timeout:60000});
    }
    if (process.argv.includes('--public-wallet')) {
      if (!process.env.CLASHY_CAPTURE_ADDRESS_FILE) throw new Error('Choose a destination for the public address');
      fs.writeFileSync(process.env.CLASHY_CAPTURE_ADDRESS_FILE, address + '\n');
    }
  }
  const selected = new Set(process.argv.slice(2));
  if (!signed && (!selected.size || selected.has('screens'))) {
    for (const width of [390,1440]) {
      await page.setViewportSize({width,height:width===390?844:900});
      for (const [id,route] of Object.entries(screens)) {
        await navigate(route);
        await clearTips();
        await shot(id + '-' + width);
      }
    }
  }
  await page.setViewportSize({width:390,height:844});
  for (const game of catalog.filter(g => !selected.size || selected.has(g.id))) {
    try {
      await filmStart(game.id);
      if (new URL(page.url()).pathname.startsWith('/games/')) await navigate('/games');
      await navigate('/games/' + game.id);
      const setup = page.getByTestId('game-' + game.id + '-setup');
      if (!await setup.count()) {
        await navigate('/games');
        await navigate('/games/' + game.id);
      }
      await setup.waitFor({timeout:9000});
      const controls = setup.locator('[data-testid=g-pick], [data-testid=g-go]').first();
      for (let attempt=0; attempt<3; attempt++) {
        // A cold Leader screen collects two minutes of real ticks before it can rank a pair.
        const timeout = game.engine === 'leader' ? 150000 : 22000;
        if (await controls.waitFor({timeout}).then(() => true, () => false)) break;
        const again = setup.getByText(/^(Try again|Retry)$/i);
        if (!await again.count() || attempt === 2) break;
        await nap(30000); await again.first().click(); await dismiss();
      }
      await clearTips();
      await shot(game.id + '-before');
      const live = page.getByTestId('game-' + game.id + '-live');
      const done = page.getByTestId('game-' + game.id + '-done');
      // An incorrect first guess can settle in the same React commit as begin().
      // Play again through the UI to photograph a genuinely live guest round.
      for (let i=0; i<16; i++) {
        if (i) await page.getByRole('button', {name:'Play again', exact:true}).click();
        await start(game, i);
        await live.or(done).first().waitFor({timeout:4000});
        if (await live.count() || !['compare','capguess','mines','whochart','rewind'].includes(game.engine)) break;
      }
      if (!await live.count()) throw new Error('Round settled immediately');
      if (game.engine === 'tapgrid') {
        await page.getByRole('button', {name:'Exit full screen',exact:true}).click();
        await page.getByRole('button', {name:'Exit full screen',exact:true}).waitFor({state:'hidden'});
      }
      const strip = page.getByTestId('round-strip').or(page.getByTestId('venue-round'));
      let outcome, detail, livePositions;
      if (signed && game.eligible.length) {
        if (game.engine === 'snipe') await live.getByRole('button', {name:/tap|buy|sell/i}).first().click();
        const confirmed = strip.getByTestId('confirmed-leg'), rejected = strip.getByTestId('failed-leg');
        const canHedgeBand = game.markets.some(m => m.variants.some(v => v.route.venue === 'phoenix-delta'));
        await confirmed.or(rejected).first().waitFor({timeout:canHedgeBand ? (game.secs + 90) * 1000 : 45000});
        if (game.settings?.blind && !await rejected.count()) {
          await strip.getByTestId('reveal-local-venue').click();
          await confirmed.filter({hasText:/\bentry\s+[\d.]/i}).or(rejected).first().waitFor({timeout:10000});
        }
        await strip.getByText(/^(queued|opening)(?:$| ·)/i).first().waitFor({state:'hidden',timeout:12000});
        if (await rejected.count()) {
          outcome = 'order-error';
          detail = (await rejected.allInnerTexts()).join(' / ').replace(/https?:\/\/\S+/g, '[endpoint omitted]');
        } else {
          await confirmed.first().waitFor();
          const labels = [/Phoenix|Pacifica|Jupiter/i, /\b(long|short)\b/i, /\bentry\s+[\d.]/i, /\bmark\s+[\d.]/i, /(?:P&L|unrealised)\s+[$−+\d-]/i];
          const positions = await confirmed.allInnerTexts();
          if (!positions.length) throw new Error('Position closed before the marked strip could be read');
          for (const text of positions) {
            const displayed = text.toLowerCase().split(/[^a-z0-9_.]+/);
            const hasMarket = game.eligible.some(symbol => displayed.includes(symbol.toLowerCase()));
            if (!hasMarket || !labels.every(re => re.test(text)))
              throw new Error('Confirmed strip is missing its eligible market or marked position details');
          }
          outcome = game.settings?.blind ? 'mystery-reveal' : 'marked-position';
        }
      }
      await strip.evaluate(el => el.scrollIntoView({block:'end',behavior:'instant'}));
      await nap(110);
      const visible = await strip.evaluate(el => {
        const r = el.getBoundingClientRect();
        const front = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return front && (el.contains(front) || front.contains(el));
      });
      if (!visible) throw new Error('Round trade strip is covered');
      if (outcome === 'order-error') {
        await strip.getByTestId('failed-leg').first().scrollIntoViewIfNeeded();
        const moment = await live.count() ? 'live' : 'settled';
        await shot(game.id + '-' + moment);
        publishSigned(game.id, ['before', moment], outcome, detail, moment);
        console.log(game.id + ' signed local leg error: ' + detail);
        if (await strip.getByTestId('confirmed-leg').count() || await strip.getByText(/^closing\b/i).count())
          await strip.getByTestId('flat-venue-round').waitFor({timeout:(game.secs + 90) * 1000});
        continue;
      }
      if (!await live.count()) throw new Error('Round settled before live capture');
      if (signed && game.eligible.length) {
        livePositions = await strip.getByTestId('confirmed-leg').evaluateAll(legs => legs.filter(leg => {
          const r = leg.getBoundingClientRect();
          return r.width && r.height && r.top >= 0 && r.bottom <= innerHeight
            && leg.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        }).map(leg => leg.innerText));
        if (!livePositions.length) throw new Error('No complete confirmed position visible in the live frame');
      }
      await shot(game.id + '-live');
      if (signed && game.eligible.length) {
        if (!await live.count() || !await strip.getByTestId('confirmed-leg').count()) throw new Error('Position changed during live capture');
        await finishSignedRound(game, live, done);
        const rejection = strip.getByTestId('failed-leg');
        const outstanding = strip.getByTestId('open-leg-error');
        const rejectedClose = outstanding.filter({hasText:/InstructionError|OrderIocMinimumNotMet|custom program error|not filled|under one venue lot|not enough margin|rejected by the venue/i});
        const terminal = strip.getByTestId('flat-venue-round').or(rejection).or(rejectedClose).first();
        try {
          await terminal.waitFor({timeout:90000});
        } catch (err) {
          if (!await outstanding.first().isVisible()) throw err;
        }
        if (await outstanding.first().isVisible()) {
          await outstanding.first().scrollIntoViewIfNeeded();
          const reason = (await outstanding.allInnerTexts()).join(' / ').replace(/https?:\/\/\S+/g, '[endpoint omitted]');
          await shot(game.id + '-settled');
          publishSigned(game.id, ['before', 'live', 'settled'], 'order-error', reason, 'settled', livePositions);
          console.log(game.id + ' signed local position still open: ' + reason);
          break; // A subsequent game needs its own fork while this position remains open.
        }
        if (await rejection.count()) {
          await rejection.first().scrollIntoViewIfNeeded();
          const reason = (await rejection.allInnerTexts()).join(' / ').replace(/https?:\/\/\S+/g, '[endpoint omitted]');
          await shot(game.id + '-settled');
          publishSigned(game.id, ['before', 'live', 'settled'], 'order-error', reason, 'settled', livePositions);
          console.log(game.id + ' signed local settlement error: ' + reason);
          continue;
        }
      }
      if (signed && game.settings?.blind) {
        await strip.scrollIntoViewIfNeeded();
        await shot(game.id + '-settled');
        publishSigned(game.id, ['before', 'live', 'settled'], outcome, undefined, undefined, livePositions);
        console.log(game.id + ' signed local live/reveal');
        continue;
      }
      if (!signed && !await live.count()) {
        fs.rmSync(path.join(staging, game.id + '-live.png'), {force:true});
        throw new Error('Round settled during live capture');
      }
      if (signed) publishSigned(game.id, ['before', 'live'], outcome, undefined, undefined, livePositions);
      fs.rmSync(output + game.id + '-blocked.png', {force:true});
      fs.rmSync(output + game.id + '-settled.png', {force:true});
      console.log(game.id + ' before/live');
    } catch (e) {
      const settled = page.getByTestId('game-' + game.id + '-done');
      if (await settled.count()) {
        const strip = page.getByTestId('round-strip').or(page.getByTestId('venue-round'));
        if (await strip.count()) await strip.evaluate(el => el.parentElement.scrollIntoView({block:'end',behavior:'instant'}));
        await shot(game.id + '-settled');
      } else if (await page.getByTestId('game-' + game.id + '-setup').count()) {
        await shot(game.id + '-blocked');
      }
      process.exitCode = 1;
      console.log(game.id + ' capture incomplete: ' + e.message.slice(0,1000).replaceAll('\n',' ') + ' | ' + (await page.locator('body').innerText()).slice(-330).replaceAll('\n',' '));
      console.log('controls', JSON.stringify(await page.locator('[data-testid="g-pick"],[data-testid="g-go"]').evaluateAll(nodes => nodes.map(n => [n.dataset.testid, Array.from(n.querySelectorAll('[tabindex], button')).slice(0,7).map(b => [b.tagName,b.getAttribute('role'),b.getAttribute('aria-label'),b.textContent?.slice(0,25)])]))));
    } finally {
      if (cdp) { await nap(3000); await filmStop().catch(err => console.log('film failed', game.id, err.message)); }
    }
  }
} finally {
  await context.close(); await browser?.close();
  if (signed) fs.rmSync(staging, {recursive: true, force: true});
}
