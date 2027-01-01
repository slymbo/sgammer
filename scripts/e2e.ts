/**
 * End-to-end browser test + screenshots for the one global game.
 *
 *   npx tsx scripts/e2e.ts                 # isolated test server (own DB, 100 s rounds)
 *   npx tsx scripts/e2e.ts https://host    # against a running server (no bell / next-round checks)
 *
 * Drives the real app in headless Chrome:
 *   1. Injects a test "Phantom" wallet whose signatures are produced in Node with a fresh
 *      ed25519 keypair → the real Sign-In With Solana flow through the UI.
 *   2. Auto-joins the live round with the 10 000 SGAM starting balance, buys and sells
 *      through the trade panel and checks the instant P&L panel updates.
 *   3. Forces a PANIC event and checks the signal flashes WITHOUT moving the layout and
 *      that trading still works while it shows.
 *   4. Switches language (German, Arabic RTL, Chinese …).
 *   5. Waits for the bell: results, the settled balance is kept, the next coin launches
 *      and the player is automatically back in.
 *   6. Desktop + mobile screenshots to screenshots/.
 */
import { chromium, type Page } from 'playwright-core';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { mkdirSync } from 'node:fs';
import { startTestServer, type TestServer } from './lib/testServer';

const OUT = 'screenshots';
mkdirSync(OUT, { recursive: true });

let server: TestServer | null = null;
const external = process.argv[2];
if (!external) { console.log('0. Starting isolated test server…'); server = await startTestServer({ roundSec: 100, breakSec: 10, bots: 16 }); }
const BASE = external ?? server!.url;

const kp = nacl.sign.keyPair();
const address = bs58.encode(kp.publicKey);
let failures = 0;
let ruggerName = ''; // the dev who rugged the coin in step 8b
const check = (cond: unknown, what: string) => { console.log(`${cond ? '  ✔' : '  ✘'} ${what}`); if (!cond) failures++; };
const num = (s: string | null) => Number((s ?? '').replace(/[^\d.-]/g, ''));

async function injectWallet(page: Page) {
  await page.exposeFunction('__sign', (msg: number[]) => Array.from(nacl.sign.detached(Uint8Array.from(msg), kp.secretKey)));
  // Injected as a string: tsx's keepNames helpers (__name) don't exist inside the page.
  await page.addInitScript(`
    (() => {
      const pk = ${JSON.stringify(address)};
      const provider = {
        isPhantom: true,
        publicKey: null,
        async connect() { this.publicKey = { toString: () => pk }; return { publicKey: this.publicKey }; },
        async signMessage(msg) { const sig = await window.__sign(Array.from(msg)); return { signature: Uint8Array.from(sig) }; },
      };
      window.phantom = { solana: provider };
    })();
  `);
}

const api = (path: string, body?: unknown) => fetch(`${BASE}/api${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--ignore-certificate-errors'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 960 }, ignoreHTTPSErrors: true, locale: 'en-US' });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await injectWallet(page);

  console.log('1. Landing + wallet sign-in');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByTestId('live-round').waitFor({ timeout: 15_000 });
  check(await page.getByTestId('live-round').isVisible(), 'landing shows the live round');
  await page.screenshot({ path: `${OUT}/01-landing.png` });
  await page.getByRole('button', { name: /Connect Phantom/ }).click();

  console.log('2. Home → Play → seated in the one global game');
  await page.getByTestId('play').waitFor({ timeout: 20_000 });
  check(true, 'after sign-in the home page asks to Play');
  await page.screenshot({ path: `${OUT}/00-home.png` });
  await page.getByTestId('play').click();
  await page.getByTestId('role').waitFor({ timeout: 20_000 });
  check(true, `signed in as ${address.slice(0, 6)}… and seated in the live round`);
  check((await ctx.cookies()).length === 0, 'no cookies were set (the session token lives in localStorage)');
  check(num(await page.getByTestId('sgam-balance').textContent()) === 10_000, 'entered with the 10,000 SGAM starting balance');
  const coin = (await page.locator('header .chip').first().textContent())?.trim() ?? '';
  check(/^\$[A-Z]{3,6}$/.test(coin), `round coin has a random ticker (${coin})`);
  await page.waitForTimeout(6000); // let the AI trade a little

  console.log('3. Buy → instant P&L');
  const before = num(await page.getByTestId('sgam-balance').textContent());
  await page.getByTestId('amount').fill('2500');
  await page.waitForTimeout(300);
  await page.getByTestId('submit').click();
  await page.getByText(/Bought .* @/).waitFor({ timeout: 10_000 });
  await page.waitForTimeout(1200);
  const after = num(await page.getByTestId('sgam-balance').textContent());
  check(Math.abs(before - after - 2500) < 0.01, `SGAM balance dropped by exactly 2,500 (${before} → ${after})`);
  const pnl1 = await page.getByTestId('open-pnl').textContent();
  check(/SGAM/.test(pnl1 ?? ''), `instant P&L visible under buy/sell: ${pnl1?.trim()}`);
  check(num(pnl1) > -2500 * 0.5, 'right after buying, the sell-all value is close to what was paid (deep curve)');
  await page.waitForTimeout(4000);
  const pnl2 = await page.getByTestId('open-pnl').textContent();
  console.log(`     P&L moved with the market: ${pnl1?.trim()} → ${pnl2?.trim()}`);
  await page.screenshot({ path: `${OUT}/02-terminal-after-buy.png` });

  console.log('3b. Chart = market cap; bundle and rug');
  check(/Market cap/i.test((await page.getByTestId('chart-mcap').textContent()) ?? ''), 'the chart shows market cap (same numbers as the top bar)');
  await page.getByTestId('side-bundle').click();
  check(await page.getByTestId('bundle-explain').isVisible(), 'Bundle tab explains anonymous wallets');
  await page.getByTestId('amount').fill('300');
  await page.getByTestId('submit').click();
  await page.getByTestId('bundle-held').waitFor({ timeout: 10_000 });
  const heldText = (await page.getByTestId('bundle-held').textContent()) ?? '';
  check(/Your bundle: [3-5] anonymous wallets/.test(heldText), `bundle bought: ${heldText.slice(0, 60).trim()}…`);
  await page.getByText('LIVE TRADES', { exact: false }).first().click().catch(() => {});
  await page.waitForTimeout(600);
  const bundleRows = await page.locator('tr', { hasText: '📦' }).count();
  check(bundleRows >= 3, `the tape shows the bundle as anonymous wallets with 📦 (${bundleRows} rows)`);
  await page.screenshot({ path: `${OUT}/23-bundle.png` });
  await page.getByTestId('rug').click();
  await page.getByText(/You dumped [3-5] wallets/).waitFor({ timeout: 10_000 });
  check(true, 'rug: the whole bundle dumped at once');
  await page.getByTestId('bundle-held').filter({ hasText: 'Dumped' }).waitFor({ timeout: 8000 }).catch(() => {});
  check(/Dumped/.test((await page.getByTestId('bundle-held').textContent()) ?? ''), 'bundle marked as dumped (one per coin)');
  await page.waitForTimeout(1500);
  check(await page.getByTestId('price').isVisible(), 'honest dev: a small dump does not end the coin');
  await page.getByTestId('side-buy').click();

  console.log('4. Signal flashes, nothing moves, trading continues');
  const box = await page.getByTestId('submit').boundingBox();
  if (server) {
    await api('/test/event', { type: 'PANIC_SELLING' });
    await page.getByTestId('signal').waitFor({ timeout: 5000 });
    check(await page.getByTestId('signal').isVisible(), `signal shown: ${(await page.getByTestId('signal').textContent())?.trim()}`);
    const box2 = await page.getByTestId('submit').boundingBox();
    check(box && box2 && box.x === box2.x && box.y === box2.y, 'layout did not move while the signal flashes');
    await page.getByTestId('side-sell').click();
    await page.getByRole('button', { name: '25%', exact: true }).click();
    await page.getByTestId('submit').click(); // clicking straight "through" the signal
    await page.getByText(/Sold for .* SGAM/).waitFor({ timeout: 10_000 });
    check(true, 'sell executed while the signal was on screen');
    await page.screenshot({ path: `${OUT}/03-signal-panic.png` });
  }

  console.log('5. Chat');
  await page.getByRole('button', { name: /^Chat/ }).first().click();
  await page.locator('input[placeholder^="Message everyone"]').fill('gm degens 🚀');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByText('gm degens 🚀').waitFor({ timeout: 5000 });
  check(true, 'chat message round-trips through the server');
  await page.getByRole('button', { name: 'Activity' }).first().click();

  console.log('6. Languages');
  const picker = page.locator('header select').first();
  await picker.selectOption('de');
  await page.getByTestId('side-buy').filter({ hasText: 'Kaufen' }).waitFor({ timeout: 3000 });
  check(true, 'German UI');
  await page.screenshot({ path: `${OUT}/04-terminal-de.png` });
  await picker.selectOption('ar');
  await page.waitForTimeout(400);
  check(await page.evaluate(() => document.documentElement.dir) === 'rtl', 'Arabic switches the layout to right-to-left');
  await page.screenshot({ path: `${OUT}/05-terminal-ar.png` });
  await picker.selectOption('zh');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/06-terminal-zh.png` });
  await picker.selectOption('en');
  check(await page.evaluate(() => document.documentElement.dir) === 'ltr', 'back to English, left-to-right');

  console.log('7. Mobile layout (same session)');
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, storageState: await ctx.storageState() });
  const mp = await mctx.newPage();
  mp.on('pageerror', (e) => errors.push('[mobile] ' + e.message));
  await mp.goto(`${BASE}/play`, { waitUntil: 'networkidle' });
  await mp.getByTestId('position').waitFor({ timeout: 15_000 });
  await mp.waitForTimeout(1500);
  await mp.screenshot({ path: `${OUT}/07-mobile-top.png` });
  await mp.screenshot({ path: `${OUT}/08-mobile-full.png`, fullPage: true });
  const scrollW = await mp.evaluate(() => document.documentElement.scrollWidth);
  check(scrollW <= 392, `no horizontal overflow on mobile (scrollWidth ${scrollW})`);

  if (server) {
    console.log('8. The bell: results, balance kept, next coin');
    await page.getByTestId('results').waitFor({ timeout: 130_000 });
    await page.waitForTimeout(1500);
    check(/IS FINISHED/.test((await page.getByTestId('finished').textContent()) ?? ''), 'break screen says the coin IS FINISHED');
    await page.screenshot({ path: `${OUT}/09-results.png` });
    await mp.waitForTimeout(500);
    await mp.screenshot({ path: `${OUT}/10-mobile-results.png` });
    check(await page.getByText(/\+\d+ XP/).isVisible(), 'results show XP gained');
    const me = await page.evaluate(() => fetch('/api/auth/me', { headers: { authorization: `Bearer ${localStorage.getItem('sgammer.session')}` } }).then((r) => r.json()));
    const kept = (await page.getByText(/Your wallet now holds/).textContent()) ?? '';
    check(Math.abs(Number(me.user.balance) / 1e6 - num(/holds ([\d,.]+) SGAM/.exec(kept)?.[1] ?? '')) < 0.01, `persistent balance = final wallet (${(Number(me.user.balance) / 1e6).toFixed(2)} SGAM)`);
    check(Number(me.user.balance) !== 10_000_000_000, 'the win/loss is kept (balance ≠ 10,000)');

    // the player chooses Play again → joined when the next coin opens
    await page.getByTestId('play-again').click();
    await page.getByTestId('waiting-next').waitFor({ timeout: 3000 });
    check(true, 'Play again: waiting for the next coin');
    await page.getByRole('button', { name: 'Close' }).click();
    await page.waitForFunction((old) => {
      const chip = document.querySelector('header .chip');
      return chip && chip.textContent?.trim() !== old;
    }, coin, { timeout: 40_000 });
    await page.getByTestId('role').waitFor({ timeout: 15_000 });
    const coin2 = (await page.locator('header .chip').first().textContent())?.trim();
    check(coin2 !== coin, `a new coin launched (${coin} → ${coin2}) and the player is back in`);
    const bal2 = num(await page.getByTestId('sgam-balance').textContent());
    check(Math.abs(bal2 - Number(me.user.balance) / 1e6) < 0.01, `entered the new round with the kept balance (${bal2})`);

    console.log('8b. A rugged coin: signal, bundle dump, liquidity pull, early end');
    // MAX: spend the whole wallet (it has decimals after gas — the old bug rounded them up and the buy failed)
    await page.getByRole('button', { name: 'MAX' }).click();
    const maxAmount = await page.getByTestId('amount').inputValue();
    await page.getByTestId('submit').click();
    await page.getByText(/Bought .* @/).waitFor({ timeout: 10_000 });
    check(true, `MAX buy works (${maxAmount} SGAM)`);
    const devLine = ((await page.getByTestId('coin-dev').textContent()) ?? '').trim();
    check(/^Dev:/.test(devLine), `the coin header shows its dev: ${devLine}`);
    await page.waitForTimeout(3000);
    await api('/test/rug', { inMs: 5000 });
    await page.getByTestId('signal').filter({ hasText: /RUG RISK/ }).waitFor({ timeout: 5000 });
    check(true, 'RUG RISK signal flashes');
    await page.screenshot({ path: `${OUT}/15-rug-signal.png` });
    await page.getByTestId('results').waitFor({ timeout: 20_000 });
    await page.waitForTimeout(1200);
    const reason = (await page.getByTestId('end-reason').textContent()) ?? '';
    check(/RUGGED/.test(reason), `results show the coin was rugged: ${reason.trim()}`);
    const by = ((await page.getByTestId('rugged-by').textContent()) ?? '').trim();
    ruggerName = ((await page.getByTestId('rugged-by').locator('span.text-down').textContent()) ?? '').replace('☠', '').trim();
    check(/Got rugged by ☠ /.test(by) && ruggerName.length > 0 && devLine.includes(ruggerName), `results say "Got rugged by ${ruggerName}" (the coin's dev)`);
    const redColor = await page.getByTestId('rugged-by').locator('span.text-down').evaluate((el) => getComputedStyle(el).color);
    check(/rgb\((2[0-9]{2}), (\d{1,2}|1[0-2]\d), /.test(redColor), `the rugger's name is red (${redColor})`);
    check(await page.getByTestId('refill-note').isVisible(), 'all-in and rugged → results promise a fresh 10,000 SGAM');
    await page.screenshot({ path: `${OUT}/16-rugged-results.png` });
    await mp.waitForTimeout(500);
    await mp.screenshot({ path: `${OUT}/17-mobile-rugged.png` });
    // no choice made → when the next coin opens, the player is sent Home and asked "Play again?"
    await page.getByTestId('play-again-prompt').waitFor({ timeout: 30_000 });
    check(new URL(page.url()).pathname === '/', 'not chosen → back on the home page');
    check(/Play again\?/.test((await page.getByTestId('play-again-prompt').textContent()) ?? ''), 'home asks "Play again?"');
    await page.waitForFunction(() => /10,000/.test(document.querySelector('[data-testid="home-sgam"]')?.textContent ?? ''), null, { timeout: 10_000 }).catch(() => {});
    check(/^10,000 /.test(((await page.getByTestId('home-sgam').textContent()) ?? '').trim()), `the wallet was refilled to 10,000 SGAM (${(await page.getByTestId('home-sgam').textContent())?.trim()})`);
    await page.screenshot({ path: `${OUT}/21-home-play-again.png` });
    await mp.getByTestId('play-again-prompt').waitFor({ timeout: 10_000 });
    await mp.screenshot({ path: `${OUT}/22-mobile-play-again.png` });
    await page.getByTestId('play').click();
    await page.getByTestId('role').waitFor({ timeout: 15_000 });
    check(true, 'Play again from home → seated in the new coin');
  }

  console.log('9. Ranking, profile, rules');
  await page.goto(`${BASE}/leaderboard`, { waitUntil: 'networkidle' });
  if (ruggerName) {
    const hist = page.getByText(`RUGGED by ${ruggerName}`).first();
    await hist.waitFor({ timeout: 10_000 }).catch(() => {});
    check(await hist.isVisible().catch(() => false), `round history says "RUGGED by ${ruggerName}"`);
  }
  await page.getByTestId('wealth-table').waitFor({ timeout: 10_000 });
  await page.screenshot({ path: `${OUT}/11-ranking.png`, fullPage: true });
  check(await page.getByText(address.slice(0, 4)).first().isVisible().catch(() => false), 'player is on the global wealth ranking');
  await page.locator('header button').nth(1).click();
  await page.getByTestId('profile-balance').waitFor({ timeout: 10_000 });
  await page.getByTestId('avatar-palm').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="user-chip"] svg')?.getAttribute('data-avatar') === 'palm', null, { timeout: 5000 }).catch(() => {});
  check(await page.getByTestId('user-chip').locator('svg').getAttribute('data-avatar') === 'palm', 'chose a tree: the round profile picture in the header changed to the palm');
  check(/SGAM/.test((await page.getByTestId('chip-sgam').textContent()) ?? ''), `SGAM shown beside the picture: ${(await page.getByTestId('chip-sgam').textContent())?.trim()}`);
  const meTree = await page.evaluate(() => fetch('/api/auth/me', { headers: { authorization: `Bearer ${localStorage.getItem('sgammer.session')}` } }).then((r) => r.json()));
  check(meTree.user?.avatar === 'palm', 'the chosen tree is saved on the server');
  await page.screenshot({ path: `${OUT}/12-profile.png`, fullPage: true });
  await page.goto(`${BASE}/rules`, { waitUntil: 'networkidle' });
  await page.locator('header select').first().selectOption('es');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/13-rules-es.png`, fullPage: true });
  await mp.goto(`${BASE}/leaderboard`, { waitUntil: 'networkidle' });
  await mp.waitForTimeout(1200);
  await mp.screenshot({ path: `${OUT}/14-mobile-ranking.png`, fullPage: true });

  console.log('10. Privacy, terms, delete-account option');
  await page.locator('header select').first().selectOption('en');
  await page.goto(`${BASE}/privacy`, { waitUntil: 'networkidle' });
  await page.getByTestId('legal-privacy').waitFor({ timeout: 10_000 });
  check(await page.getByText('No cookies.', { exact: false }).isVisible(), 'privacy page says: no cookies, no tracking');
  check(!/@|mailto:/.test((await page.getByTestId('legal-privacy').textContent()) ?? ''), 'no contact address on the privacy page');
  await page.screenshot({ path: `${OUT}/18-privacy.png`, fullPage: true });
  await page.goto(`${BASE}/terms`, { waitUntil: 'networkidle' });
  await page.getByTestId('legal-terms').waitFor({ timeout: 10_000 });
  check(true, 'terms page renders');
  await mp.goto(`${BASE}/privacy`, { waitUntil: 'networkidle' });
  await mp.waitForTimeout(600);
  await mp.screenshot({ path: `${OUT}/19-mobile-privacy.png`, fullPage: true });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.locator('header button').nth(1).click().catch(() => {});
  const meNow = await page.evaluate(() => fetch('/api/auth/me', { headers: { authorization: `Bearer ${localStorage.getItem('sgammer.session')}` } }).then((r) => r.json()));
  await page.goto(`${BASE}/profile/${meNow.user.id}`, { waitUntil: 'networkidle' });
  await page.getByTestId('delete-account').waitFor({ timeout: 10_000 });
  check(true, 'own profile offers “Delete my account” (no contact needed)');

  console.log('11. Phone without a wallet extension: Phantom/Solflare connect links (same window)');
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  const pp = await phone.newPage();
  pp.on('pageerror', (e) => errors.push('[phone] ' + e.message));
  await pp.goto(BASE, { waitUntil: 'networkidle' });
  await pp.getByTestId('link-phantom').waitFor({ timeout: 10_000 });
  const ph = new URL((await pp.getByTestId('link-phantom').getAttribute('href'))!);
  const sf = new URL((await pp.getByTestId('link-solflare').getAttribute('href'))!);
  check(ph.href.startsWith('https://phantom.com/ul/v1/connect?') && sf.href.startsWith('https://solflare.com/ul/v1/connect?'), 'Phantom and Solflare official connect links');
  check(ph.searchParams.get('redirect_link') === `${new URL(BASE).origin}/?wallet-return=connect-phantom`, 'the wallet sends the player back to SGAMMER');
  check(await pp.getByTestId('link-phantom').getAttribute('target') === null, 'the link opens in the same window (no new tab)');
  await pp.screenshot({ path: `${OUT}/20-phone-wallet-links.png` });
  await phone.close();

  console.log('\nBrowser errors:', errors.length ? errors : 'none');
  if (errors.length) failures++;
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await browser.close();
  await server?.stop();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nALL E2E CHECKS PASSED');
process.exit(failures ? 1 : 0);
