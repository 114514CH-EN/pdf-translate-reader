// 复习: the daily round, forgetting and undoing, all cards, formula cards, questions of a page,
// the pet on the stack, and its memory across browsers.
//   node tools/e2e/review.js http://127.0.0.1:8780 <doc id> [screenshot folder]
// The document needs a glossary of 4+ terms that occur in it. The assistant must be set up with a
// stand-in model: 公式卡 and 本页自测 each call it once.
// Learns 5 new words a run; a data folder has room for five runs a day (30 new cards a day is the most).
const { chromium } = require('playwright');
const [B = 'http://127.0.0.1:8780', DOC = '8', SHOTS = ''] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch(); let bad = 0; const errs = [];
  const check = (n, ok, got = '') => { if (!ok) bad++; console.log(ok ? 'ok ' : 'BAD', n, ok ? '' : JSON.stringify(got)); };
  const open = async (path = '/', seed = {}, state = null) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 820 } });
    if (!state) await ctx.route('**/api/pet/state', (r) => r.fulfill({ json: { rev: 0, keys: {} } }));
    const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
    p.on('response', (r) => { if (r.status() >= 400 && !/summary/.test(r.url())) errs.push(`${r.status()} ${r.url()}`); });
    await p.addInitScript(([doc, seed]) => { if (sessionStorage.seeded) return; sessionStorage.seeded = '1'; localStorage.setItem('pdftr.openTabs', JSON.stringify([doc])); for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v); }, [DOC, seed]);
    await p.goto(B + path); await p.locator('.doc-tab').first().waitFor(); await p.waitForTimeout(2600);
    return { ctx, p };
  };
  const get = (p, u) => p.evaluate((u) => fetch(u).then((r) => r.json()), u);
  const day = (p) => p.evaluate(() => { const d = new Date(Date.now() - 4 * 3600e3); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png` }); };
  const key = async (p, k, ms = 330) => { await p.keyboard.press(k); await p.waitForTimeout(ms); };
  const word = (p) => p.locator('.rv-card .rv-front').innerText();
  const birds = (p) => p.locator('.rv-mark').count();
  // the numbers on the box: tomorrow … in a week, later
  const box = (p) => p.locator('.rv-week [data-slot]').evaluateAll((all) => all.map((e) => Number(e.querySelector('b')?.textContent || 0)));
  const sum = (a) => a.reduce((n, x) => n + x, 0);

  let cleanup = async () => undefined;
  { // ---- the daily round ----
    const { ctx, p } = await open('/');
    // a glossary of its own (words of the document), everything else put aside for the time being
    const send = (m, u, body) => p.evaluate(([m, u, body]) => fetch(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then((r) => r.json()), [m, u, body]);
    const others = (await get(p, '/api/review/cards')).filter((c) => c.state === 'on'); for (const c of others) await send('PUT', `/api/review/cards/${c.id}`, { state: 'off' });
    const known = new Set((await get(p, `/api/glossary?doc_id=${DOC}`)).flatMap((t) => t.src_term.toLowerCase().split(/\s+/)));
    const pages = await Promise.all([1, 2, 3, 4, 5].map((n) => get(p, `/api/documents/${DOC}/pages/${n}/blocks`).catch(() => ({}))));
    const words = [...new Set(pages.flatMap((g) => g.blocks ?? []).filter((k) => k.type === 'paragraph').flatMap((k) => k.text.toLowerCase().match(/\b[a-z]{7,}\b/g) ?? []))].filter((w) => !known.has(w));
    await send('PUT', '/api/review/prefs', { per_day: 100, new_per_day: 30 });
    // (a word from an earlier run has been learnt and is not due: the program remembers it although the term was deleted)
    const made = []; const mine = [];
    for (const w of words) {
      if (mine.length === 5) break;
      const t = await send('POST', '/api/glossary', { doc_id: DOC, src_term: w, tgt_term: `译${w}`, status: 'approved' });
      if ((await get(p, `/api/review/today?day=${await day(p)}`)).cards.some((c) => c.front === w)) { made.push(t); mine.push(w); } else await p.evaluate((id) => fetch(`/api/glossary/${id}`, { method: 'DELETE' }), t.id);
    }
    cleanup = async (p) => { await p.evaluate(async ([made, others]) => { for (const t of made) await fetch(`/api/glossary/${t}`, { method: 'DELETE' }); for (const c of others) await fetch(`/api/review/cards/${c}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"state":"on"}' }); }, [made.map((t) => t.id), others.map((c) => c.id)]); };
    await p.reload(); await p.waitForTimeout(2800);
    const today = await get(p, `/api/review/today?day=${await day(p)}`); check('terms join by themselves, with their sentence', mine.length === 5 && mine.every((w) => today.cards.some((c) => c.front === w && c.context.toLowerCase().includes(w))), today.cards.map((c) => c.front)); const doneBefore = today.done;
    const badge = await p.locator('.review-tab .lib-count').innerText().catch(() => ''); check('the tab says how many', Number(badge) >= 1, badge);
    await p.click('.review-tab'); await p.locator('.rv-card').waitFor(); await p.waitForTimeout(900); await shot(p, 'front');
    const box0 = await box(p); check('the box has a place for every day of the week, and one for later', box0.length === 8 && box0[0] === today.ahead[0].n && sum(box0) === today.learning - today.due, [box0, today.ahead, today.learning, today.due]);
    check('no bird before the first card', await birds(p) === 0, await birds(p));
    check('the clock on the tower is right', await p.evaluate(() => { const d = new Date(); const a = [...document.querySelectorAll('.sc-clock .sc-hand')].map((h) => Number(/rotate\(([-\d.]+)/.exec(h.getAttribute('transform') ?? '')?.[1])); const off = (x, y) => Math.min(Math.abs(x - y), 360 - Math.abs(x - y)); const m = d.getMinutes() * 6; return a.length === 2 && a.some((x) => off(x % 360, m) <= 7) && a.some((x) => off(x % 360, (d.getHours() % 12) * 30 + m / 12) <= 2); }));
    const first = await word(p); const total = Number(/共 (\d+) 张/.exec(await p.locator('.rv-count').innerText())[1]);
    check('the answer is folded away', await p.locator('.rv-back').innerText().catch(() => '') === '' && await p.locator('.rv-grades').count() === 0);
    const before = await p.locator('.rv-word, .rv-passage').first().boundingBox();
    await key(p, 'Space', 500); const after = await p.locator('.rv-word, .rv-passage').first().boundingBox();
    check('it unfolds below; the question stays where it is', (await p.locator('.rv-back').innerText()).length > 0 && Math.abs(before.y - after.y) < 1, [before.y, after.y]); await shot(p, 'back');
    await key(p, '1', 450); check('the next card comes', await word(p) !== first && /第 2 张/.test(await p.locator('.rv-count').innerText()), await p.locator('.rv-count').innerText());
    await p.keyboard.press('Control+z'); await p.waitForTimeout(500); check('undo brings the last one back', await word(p) === first, await word(p));
    check('nothing has landed yet', String(await box(p)) === String(box0) && await birds(p) === 0, await box(p));
    // a card that is remembered flies into the box; undone, it comes out of it
    await key(p, 'Space'); const says = await p.locator('.rv-grades .g-3 small').innerText(); const to = says === '明天' ? 1 : Math.min(8, Number(/\d+/.exec(says)[0]));
    await key(p, '3', 1100); const box1 = await box(p); check('a remembered card lands on the day it comes back', box1[to - 1] === box0[to - 1] + 1 && sum(box1) === sum(box0) + 1, [says, box0, box1]);
    check('and a bird on the line', await birds(p) === 1 && await p.locator('.rv-ghost').count() === 0, await birds(p));
    await p.keyboard.press('Control+z'); await p.waitForTimeout(500); check('undo takes both away', String(await box(p)) === String(box0) && await birds(p) === 0 && await word(p) === first, [await box(p), await birds(p)]);
    await key(p, 'Space'); await key(p, '3', 90); await p.keyboard.press('Control+z'); await p.waitForTimeout(1100); check('also while it is in the air', String(await box(p)) === String(box0) && await p.locator('.rv-ghost').count() === 0, await box(p));
    const again = await get(p, '/api/review/today?day=' + await day(p)); check('and takes the answer back', again.cards.some((c) => first.includes(c.front ?? c.name ?? c.q)), first);
    await key(p, 'Space'); await key(p, '1', 450);
    let seen = 1; let came = false; for (let i = 0; i < total + 5 && await p.locator('.rv-card').count(); i++) { if (/刚才忘的/.test(await p.locator('.rv-count').innerText())) { came = (await word(p)) === first; } else seen += 1; await key(p, 'Space', 130); await key(p, '3'); }
    check('a forgotten card comes round again', came); check('every card was asked once', seen === total, [seen, total]);
    await p.waitForTimeout(500); check('the round ends with a word', /做完了/.test(await p.locator('.rv-end').innerText()) && /忘了的 1 张/.test(await p.locator('.rv-end').innerText()), await p.locator('.rv-end').innerText()); await shot(p, 'end');
    const t = await get(p, '/api/review/today?day=' + await day(p)); check('it comes back tomorrow, the others later', t.ahead[0].n >= 1 && t.done - doneBefore === total, [t.ahead[0], t.done, total]);
    check('the box says the same as the program', await (async () => { await p.waitForTimeout(900); const now = await box(p); return now[0] === t.ahead[0].n && sum(now) === t.learning - t.due; })(), [await box(p), t.ahead, t.learning, t.due]);
    check('one bird for every card', await birds(p) === total, [await birds(p), total]);
    // the time outside: chosen once, kept
    const hour = () => p.locator('.rv').getAttribute('data-hour');
    for (const [name, want] of [['夜里', 'night'], ['清晨', 'dawn']]) { await p.locator('.rv-sky .icon-btn').click(); await p.locator('.rv-sky .menu').getByText(name).click(); await p.waitForTimeout(150); check(`outside: ${want}`, await hour() === want, await hour()); }
    await p.locator('.rv-sky .icon-btn').click(); await p.keyboard.press('Escape'); await p.waitForTimeout(150); check('Escape closes the menu only', await p.locator('.rv-sky .menu').count() === 0 && await p.locator('.rv').count() === 1);
    await p.locator('.rv-sky .icon-btn').click(); await p.locator('.rv-sky .menu').getByText('不要背景').click(); await p.waitForTimeout(150); check('or nothing outside', await p.locator('.sc-view').count() === 0 && await p.locator('.rv-week').isVisible());
    await key(p, 'Escape', 300); await p.click('.review-tab'); await p.locator('.rv-end').waitFor(); check('it is remembered', await p.locator('.sc-view').count() === 0);
    await p.locator('.rv-sky .icon-btn').click(); await p.locator('.rv-sky .menu').getByText('跟着时间').click();
    await p.getByText('看全部卡片').click(); await p.locator('.rv-row').first().waitFor(); const rows = await p.locator('.rv-row').count(); check('all cards are listed', rows >= total, rows);
    const name = (await p.locator('.rv-row-title').first().innerText()).trim(); await p.locator('.rv-all .home-search input').fill(name); await p.waitForTimeout(150); check('and can be searched', await p.locator('.rv-row').count() >= 1 && await p.locator('.rv-row').count() <= rows);
    await p.locator('.rv-row').first().click(); await p.getByText('不再问这张').click(); await p.waitForTimeout(300); check('one can be put aside', (await p.locator('.rv-row-when').first().innerText()) === '不再问'); await shot(p, 'all');
    await p.getByText('重新开始问').click(); await p.waitForTimeout(300);
    await p.locator('.rv-row-do').getByText(/看原文第/).click(); await p.waitForTimeout(900); check('and shows where it is from', await p.locator('.rv').count() === 0 && await p.locator('.pdf-page').count() > 0);
    await ctx.close(); }

  { // ---- formula cards and questions ----
    const { ctx, p } = await open('/');
    const sel = await p.evaluate(() => { const s = [...document.querySelectorAll('.pdf-page .textLayer span')].map((e) => e.getBoundingClientRect()).find((r) => r.top > 150 && r.top < 600 && r.width > 120); return s && [Math.round(s.left), Math.round(s.top + s.height / 2), Math.round(s.width)]; });
    check('there is text to select', !!sel);
    await p.evaluate(() => { const s = [...document.querySelectorAll('.pdf-page .textLayer span')].find((e) => e.getBoundingClientRect().top > 150 && e.getBoundingClientRect().width > 120); s.textContent = 'fs = 2 B'; });
    await p.mouse.move(sel[0] + 1, sel[1]); await p.mouse.down(); await p.mouse.move(sel[0] + sel[2] + 30, sel[1], { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(300);
    await p.locator('.sel-bar [aria-label=做成公式卡]').click(); await p.waitForTimeout(300); check('says that it is writing', await p.locator('.rv-card.is-writing').count() === 1);
    await p.locator('.rv-parts').waitFor(); await p.waitForTimeout(300); const card = await p.locator('.rv-card').innerText();
    check('what each quantity is, why, and why this way', /为什么需要它/.test(card) && /为什么是这个样子/.test(card) && await p.locator('.rv-parts dt .katex').count() >= 1); check('with the formula as printed', await p.locator('.rv-print img').evaluate((i) => i.complete && i.naturalWidth > 10)); await shot(p, 'formula');
    await p.getByText('改内容').click(); await p.locator('.rv-form input').first().fill('改过的名字'); await p.getByRole('button', { name: '保存' }).click(); await p.waitForTimeout(400); check('it can be put right by hand', (await p.locator('.rv-word').innerText()) === '改过的名字');
    await p.locator('.rv-go').click(); await p.waitForTimeout(400);
    await p.locator('.quick-row').getByText('本页自测').click(); await p.locator('.rv-options, .rv-question').first().waitFor(); await p.waitForTimeout(300);
    const n = Number(/共 (\d+) 张/.exec(await p.locator('.rv-count').innerText())[1]); await shot(p, 'question');
    for (let i = 0; i < n; i++) { if (await p.locator('.rv-options button').count()) { const card = (await get(p, `/api/documents/${DOC}/quiz?page_no=${await p.evaluate(() => Number(/第 (\d+) 页/.exec(document.querySelector('.rv-head h1').textContent)[1]))}`)).cards.slice(-n)[i]; await key(p, String(i === 0 ? ((card.answer + 1) % card.options.length) + 1 : card.answer + 1), 250); if (i === 0) check('a wrong choice shows the right one', await p.locator('.rv-options .is-wrong').count() === 1 && await p.locator('.rv-options .is-right').count() === 1); await key(p, 'Enter'); } else { await key(p, 'Space', 200); await key(p, '3'); } }
    await p.waitForTimeout(300); check('a bird for every right answer', await birds(p) === n - 1, [await birds(p), n]); check('the result', new RegExp(`${n} 道题，答对 ${n - 1} 道`).test(await p.locator('.rv-end h2').innerText()), await p.locator('.rv-end').innerText());
    let calls = 0; p.on('request', (r) => { if (r.method() === 'POST' && /\/quiz$/.test(r.url())) calls++; });
    await key(p, 'Escape'); await p.locator('.quick-row').getByText('本页自测').click(); await p.locator('.rv-question').waitFor(); check('doing them again calls no model', calls === 0, calls); await key(p, 'Escape');
    await ctx.close(); }

  { // ---- every theme has a place of its own (with invented cards: nothing is written) ----
    const seen = new Set();
    for (const theme of ['light', 'dark', 'oled', 'eink', 'mint', 'swiss', 'glass', 'brutal', 'organic', 'ink', 'journal', 'blueprint', 'study', 'pixel']) {
      const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } }); const p = await ctx.newPage();
      p.on('pageerror', (e) => errs.push(`${theme}: ${e.message}`)); p.on('console', (m) => { if (/render failed/.test(m.text())) errs.push(`${theme}: ${m.text().slice(0, 200)}`); });
      const cards = Array.from({ length: 6 }, (_, i) => ({ id: 90_000 + i, kind: 'term', front: `word ${i}`, back: '词', context: `a word ${i} in a line`, doc_id: null, page_no: null, doc_title: 'Notes', state: 'on', next: { 1: 1, 2: 2, 3: 12 } }));
      await ctx.route('**/api/pet/state', (r) => r.fulfill({ json: { rev: 0, keys: {} } }));
      await ctx.route('**/api/review/today*', (r) => r.fulfill({ json: { day: '2026-05-01', cards, due: 6, fresh: 0, done: 2, streak: 9, ahead: [2, 3, 4, 5, 6, 7, 8].map((n) => ({ day: `2026-05-0${n}`, n })), learning: 50, prefs: { per_day: 20, new_per_day: 6 } } }));
      await ctx.route('**/api/review/cards/*/grade*', (r) => r.fulfill({ json: { log_id: 1 } })); await ctx.route('**/api/review/grade*', (r) => r.fulfill({ json: { log_id: 1 } }));
      await ctx.route('**/api/settings', async (r) => { if (r.request().method() !== 'GET') return r.abort(); const got = await r.fetch(); const j = await got.json(); j.ui = { ...j.ui, theme }; return r.fulfill({ json: j }); });
      await p.addInitScript((doc) => localStorage.setItem('pdftr.openTabs', JSON.stringify([doc])), DOC);
      await p.goto(B + '/'); await p.waitForTimeout(1800); await p.click('.review-tab'); await p.locator('.rv-card').waitFor(); await p.waitForTimeout(700);
      const world = await p.locator('.rv').getAttribute('data-world'); const isNew = !seen.has(world); seen.add(world);
      const box0 = await box(p); const none = await birds(p);
      for (let i = 0; i < 3; i++) { await key(p, 'Space', 120); await key(p, '3', 1250); }
      const three = await birds(p); const box1 = await box(p); await shot(p, `place-${theme}`);
      await p.keyboard.press('Control+z'); await p.waitForTimeout(400); const two = await birds(p); const box2 = await box(p);
      const streakSays = await p.locator('.rv-days').getAttribute('title'); const here = await p.locator('.rv-docs .is-here').count();
      await p.locator('.rv-sky .icon-btn').click(); await p.locator('.rv-sky .menu').getByText('不要背景').click(); await p.waitForTimeout(200); const plain = await p.locator('.rv > .sc').count() === 0 && await p.locator('.rv-card').isVisible();
      check(`${theme}: ${world}`, isNew && none === 0 && three === 3 && two === 2 && box0.length === 8 && box0[7] === 50 - 6 - 35 && box1[7] === box0[7] + 3 && box2[7] === box0[7] + 2 && /9/.test(streakSays) && here === 1 && plain, { isNew, none, three, two, box0, box1, box2, streakSays, here, plain });
      await ctx.close();
    } }

  { // ---- the pet ----
    const looks = JSON.stringify({ kind: 'builtin', url: '/pet/page.svg', size: 110, faces: 'front', poses: {}, tint: 'white' });
    const { ctx, p } = await open('/pet', { 'pdftr.pet.appearance': looks, 'pdftr.pet.album': JSON.stringify({ hello: '2020-01-01', dress: false }), 'pdftr.pet.climb': 'on' });
    await p.locator('.pet-hit').click({ button: 'right' }); await p.getByText('今日复习').click(); await p.locator('.rv').waitFor(); await p.waitForTimeout(500);
    if (await p.getByText('再来 10 张').count()) await p.getByText('再来 10 张').click();
    if (await p.locator('.rv-deck').count()) {
      await p.waitForTimeout(2300); const deck = await p.locator('.rv-deck').boundingBox(); const pet = await p.locator('.pet').boundingBox();
      check('it keeps quiet meanwhile', await p.locator('.pet-tip').count() === 0);
      check('it stands on the stack', Math.abs(pet.y + pet.height - deck.y) < 16 && pet.x > deck.x && pet.x < deck.x + deck.width, [pet, deck]); await shot(p, 'pet');
    } else console.log('--  no card left for the pet to stand on');
    await p.getByRole('tab', { name: '全部卡片' }).click(); await p.waitForTimeout(5200);
    const over = await p.evaluate(() => { const a = document.querySelector('.pet').getBoundingClientRect(); return [...document.querySelectorAll('.rv [data-prop]')].map((e) => e.className).filter((s) => { const b = document.getElementsByClassName(s)[0].getBoundingClientRect(); return b.width && Math.min(a.right, b.right) - Math.max(a.left, b.left) > a.width * 0.2 && a.bottom > b.top; }); });
    check('with nothing to stand on it keeps off the things on the sill', !over.length, over); await shot(p, 'pet-all');
    await key(p, 'Escape', 1500); check('and comes down again', await p.locator('.rv').count() === 0 && (await p.locator('.pet').boundingBox()).y > 500);
    await ctx.close();
    // ---- its memory ----
    const one = await open('/pet', { 'pdftr.pet.appearance': looks, 'pdftr.pet.bond': JSON.stringify({ v: 2, xp: 777, treats: 3, charm: 'none' }), 'pdftr.pet.album': JSON.stringify({ hello: '2020-01-01' }) }, true);
    await one.p.waitForTimeout(7500); await one.ctx.close();
    const two = await open('/pet', {}, true); check('another browser knows the same pet', JSON.parse(await two.p.evaluate(() => localStorage.getItem('pdftr.pet.bond') ?? '{}')).xp >= 777, await two.p.evaluate(() => localStorage.getItem('pdftr.pet.bond')));
    await cleanup(two.p); await two.p.evaluate(() => fetch('/api/review/prefs', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"per_day":20,"new_per_day":6}' })); await two.ctx.close(); }
  check('no errors', !errs.length, errs);
  await b.close(); console.log(bad ? `${bad} BAD` : 'all ok'); process.exit(bad ? 1 : 0);
})();
