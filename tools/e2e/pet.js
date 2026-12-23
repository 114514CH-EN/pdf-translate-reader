// The pet's notebook and games: greeting, focus → bookmark, a document read to the end, diary,
// matching pairs, wrong terms, the eye break, festivals.
//   node tools/e2e/pet.js http://127.0.0.1:8780 <doc id> <title> [screenshot folder]
// The document needs 5–10 pages and a glossary of 4+ terms. Runs on a clock of its own.
const { chromium } = require('playwright');
const [B = 'http://127.0.0.1:8780', DOC = '8', TITLE = 'signals-notes', SHOTS = ''] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch(); let bad = 0; const errs = [];
  const check = (n, ok, got = '') => { if (!ok) bad++; console.log(ok ? 'ok ' : 'BAD', n, ok ? '' : JSON.stringify(got)); };
  const open = async (when, seed = {}, size = { width: 1280, height: 800 }) => {
    const ctx = await b.newContext({ viewport: size, timezoneId: 'Europe/London', deviceScaleFactor: 2 }); await ctx.route('**/api/pet/state', (r) => r.fulfill({ json: { rev: 0, keys: {} } })); await ctx.route('**/api/review/today*', (r) => r.fulfill({ status: 200, json: { day: '', cards: [], due: 0, fresh: 0, done: 0, streak: 0, ahead: [], learning: 0, prefs: { per_day: 20, new_per_day: 6 } } })); const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(e.message)); p.on('response', (r) => { if (r.status() >= 400 && !/summary/.test(r.url())) errs.push(`${r.status()} ${r.url()}`); });
    await p.clock.install({ time: new Date(when) });
    await p.addInitScript(([tabs, seed]) => { if (sessionStorage.seeded) return; sessionStorage.seeded = '1'; localStorage.setItem('pdftr.openTabs', tabs); localStorage.setItem('pdftr.pet.pos', '{"ratio":0.5}'); for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); }, [JSON.stringify([DOC]), seed]);
    await p.goto(B + '/pet'); await p.locator('.doc-tab', { hasText: TITLE }).waitFor(); await p.clock.runFor(1500); await p.waitForTimeout(600);
    return { ctx, p };
  };
  /** let `ms` pass on the page's clock, then let it draw */
  const pass = async (p, ms) => { await p.clock.runFor(ms); await p.waitForTimeout(90); };
  const say = (p) => p.evaluate(() => document.querySelector('.pet-say')?.textContent ?? '');
  const album = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('pdftr.pet.album') ?? '{}'));
  const PLAY = ['翻牌', '考术语', '猜拳', '今日签', '歇眼', '扔球'];
  const menu = async (p, item) => { await p.locator('.pet-hit').click({ button: 'right' }); if (PLAY.includes(item)) await p.locator('.pet-menu').getByText('玩一会').click(); const at = ['书签', '日记'].includes(item) ? '它的本子' : item; await p.locator('.pet-menu').getByText(at, { exact: false }).first().click(); await pass(p, 300); if (item === '日记') await p.getByRole('tab', { name: '日记' }).click(); await pass(p, 200); };
  const shot = async (p, name) => { // the pet and what is over it
    if (!SHOTS) return;
    const r = await p.locator('.pet').boundingBox(); const v = p.viewportSize(); const x = Math.min(Math.max(0, r.x + r.width / 2 - 190), v.width - 380); const y = Math.max(0, r.y + r.height + 14 - 540);
    await p.screenshot({ path: `${SHOTS}/${name}.png`, clip: { x, y, width: 380, height: 540 } });
  };
  const active = (p) => p.mouse.move(300 + Math.random() * 50, 300);

  { // ---- a day with it ----
    const { p, ctx } = await open('2027-04-20T09:00:00', { 'pdftr.pet.album': { met: '2027-04-01', days: { '2027-04-19': { pages: 14, minutes: 40, focus: 1, docs: ['Circuit theory'], done: [], marks: ['sine'] } }, marks: { sine: '2027-04-19' } } });
    await active(p); await pass(p, 2500);
    check('says hello once a day', /早上好！昨天读了 14 页/.test(await say(p)), await say(p)); await shot(p, 'hello');
    await pass(p, 8000);
    await menu(p, '25 分'); await pass(p, 3000); check('reads along while focusing', await p.locator('.pet-book').count() === 1); await shot(p, 'focus');
    await pass(p, 6 * 60_000); check('does not doze off while focusing', await p.locator('.pet-zzz').count() === 0);
    for (let i = 0; i < 1300 && await p.locator('.pet-pill.is-break').count() === 0; i++) await p.clock.runFor(1000);
    await pass(p, 300);
    const a = await album(p); check('a focus round finds a bookmark', Object.keys(a.marks).length === 2 && a.drawn === 1, a.marks); check('and it says which', /发现了一张「.+」书签/.test(await say(p)), await say(p)); check('and holds it up', await p.locator('.pet-found .pet-mark-art').count() === 1); await shot(p, 'found');
    await active(p); await pass(p, 8600); const offer = await p.locator('.pet-tip').innerText().catch(() => ''); check('then offers an eye break', /歇一分钟眼睛/.test(offer), offer);
    await p.getByText('好啊').click(); await pass(p, 1000); await shot(p, 'rest'); check('eye break opens', await p.getByText('看看远处').count() === 1);
    for (let i = 0; i < 64; i++) await pass(p, 1000);
    check('eye break ends with a treat', /送你一份零食/.test(await p.locator('.pet-play').innerText()), await p.locator('.pet-play').innerText()); await p.getByText('继续读').click();
    // read it to the end
    const n = Number((await p.locator('.toolbar').innerText()).match(/\/\s*(\d+)/)[1]); const box = p.locator('.toolbar input').first();
    let heard = '';
    for (let i = 1; i <= n; i++) { await box.fill(String(i)); await box.press('Enter'); await p.waitForTimeout(150); await pass(p, 8600); const t = await say(p); if (/读完了/.test(t)) { heard = t; await shot(p, 'finished'); } }
    const z = await album(p); check('a document read to the end earns 卷轴', !!z.marks.scroll && z.finished.length === 1, z); check('and says so', /读完了！真厉害，还捡到了「卷轴」/.test(heard), heard);
    await pass(p, 8000); await menu(p, '日记'); const d = await p.locator('.pet-diary').innerText(); check('diary has today and yesterday', /4月20日/.test(d) && /4月19日/.test(d) && /读完了/.test(d) && d.includes(TITLE), d); await shot(p, 'diary');
    await p.getByRole('tab', { name: '书签' }).click(); await pass(p, 900); check('book of 24', await p.locator('.pet-mark').count() === 24 && await p.locator('.pet-mark:not(.is-missing)').count() === 3); await shot(p, 'marks');
    await p.locator('.pet-mark.is-missing').last().click(); check('a missing special one says how', /在节日当天读一页/.test(await p.locator('.pet-mark-card').innerText())); await shot(p, 'marks-missing');
    await p.getByRole('tab', { name: '亲密度' }).click(); await pass(p, 600); await shot(p, 'bond'); await p.keyboard.press('Escape');
    await p.reload(); await pass(p, 6000); check('no second hello, notebook kept', !/早上好/.test(await say(p)) && Object.keys((await album(p)).marks).length === 3); await ctx.close(); }

  { // ---- games ----
    const { p, ctx } = await open('2027-04-21T14:00:00', { 'pdftr.pet.album': { hello: '2027-04-21' } });
    await p.locator('.pet-hit').click({ button: 'right' }); await pass(p, 300); if (SHOTS) await p.screenshot({ path: `${SHOTS}/menu.png` }); await p.keyboard.press('Escape');
    await menu(p, '翻牌'); await p.waitForTimeout(400); await pass(p, 400); check('eight cards face down', await p.locator('.pet-pair').count() === 8 && await p.locator('.pet-pair.is-up').count() === 0);
    check('a covered card gives nothing away', (await p.locator('.pet-pair').allInnerTexts()).every((t) => !t.trim()));
    const terms = await p.evaluate((d) => fetch(`/api/glossary?doc_id=${d}`).then((r) => r.json()), DOC); const mate = new Map(terms.flatMap((t) => [[t.src_term, t.tgt_term], [t.tgt_term, t.src_term]]));
    const seen = new Map(); const card = (k) => p.locator('.pet-pair').nth(k); let shotDone = false;
    const turn = async (k) => { await card(k).click(); await pass(p, 60); const t = (await card(k).innerText()).trim(); seen.set(t, k); return t; };
    for (let guard = 0; guard < 12 && await p.locator('.pet-pair.is-found').count() < 8; guard++) {
      const known = [...seen].find(([t, k]) => seen.has(mate.get(t)) && true) && [...seen].filter(([t]) => seen.has(mate.get(t)));
      let pick = null; for (const [t, k] of known || []) if (!(await card(k).getAttribute('class')).includes('is-found')) { pick = [k, seen.get(mate.get(t))]; break; }
      if (pick) { await card(pick[0]).click(); await card(pick[1]).click(); }
      else { const rest = [...Array(8).keys()].filter((k) => ![...seen.values()].includes(k)); const t = await turn(rest[0]); if (seen.has(mate.get(t))) await card(seen.get(mate.get(t))).click(); else await turn(rest[1]); }
      await p.waitForTimeout(280); if (!shotDone && guard === 2) { await shot(p, 'pairs'); shotDone = true; } await pass(p, 1300);
    }
    check('all pairs found', /次就全找到了/.test(await p.locator('.pet-play').innerText()), await p.locator('.pet-play').innerText()); await p.keyboard.press('Escape');
    await menu(p, '考术语'); await p.waitForTimeout(400); await pass(p, 400); let wrong = '';
    for (let i = 0; i < 5; i++) { const ask = (await p.locator('.pet-quiz-ask').innerText()).trim(); const opts = await p.locator('.pet-quiz-option').allInnerTexts(); const good = opts.findIndex((o) => o.trim() === mate.get(ask)); const k = i === 0 ? (good + 1) % opts.length : good; if (i === 0) { const t = terms.find((t) => t.src_term === ask || t.tgt_term === ask); wrong = t.src_term; } await p.locator('.pet-quiz-option').nth(k).click(); await p.locator('.pet-play-choices .primary').click(); if (terms.length < 5 && i === terms.length - 1) break; }
    check('the missed term is shown again', (await p.locator('.pet-missed').innerText()).includes(wrong)); const weak = await p.evaluate(() => fetch('/api/review/weak-terms').then((r) => r.json())); check('and remembered', weak.includes(wrong.toLowerCase()), weak); await shot(p, 'quiz');
    await p.getByText('再来一轮').click(); await p.waitForTimeout(400); await pass(p, 300); const first = (await p.locator('.pet-quiz-ask').innerText()).trim(); check('and asked first next time', first === wrong || first === mate.get(wrong), first); await ctx.close(); }

  for (const [when, id, words] of [['2026-12-25T10:00:00', 'xmas', '圣诞快乐'], ['2027-02-06T10:00:00', 'spring', '过年好'], ['2027-03-14T10:00:00', 'pi', '圆周率日'], ['2027-09-15T19:00:00', 'moon', '中秋快乐']]) {
    const { p, ctx } = await open(when); await active(p); await pass(p, 2300); check(`festival ${id}`, (await say(p)).includes(words) && await p.locator(`.pet-charm .is-${id}`).count() === 1, await say(p)); await shot(p, `fest-${id}`);
    if (id === 'xmas') { await pass(p, 9000); check('a page on the day earns 灯笼', !!(await album(p)).marks.lantern); await menu(p, 'Lv.'); await p.getByText('过节时换上节日装扮').click(); await pass(p, 100); check('dressing up can be turned off', await p.locator('.pet-charm .is-fest').count() === 0); }
    await ctx.close(); }

  { // ---- levels: a bond from the six-level days keeps its level; a game can raise it; the menu fits ----
    const old = { treats: 9, day: '2027-04-22', fed: 0, won: 0, drawn: true, rps: { win: 0, lose: 0, draw: 0 }, quiz: { right: 0, total: 0 } }; const seed = { 'pdftr.pet.album': { hello: '2027-04-22' } };
    const { p, ctx } = await open('2027-04-22T14:00:00', { ...seed, 'pdftr.pet.bond': { ...old, xp: 470, charm: 'halo' } }, { width: 1280, height: 760 });
    await p.locator('.pet-hit').click({ button: 'right' }); await pass(p, 300); const m = await p.locator('.pet-menu').boundingBox(); check('the menu ends inside the window', m.y >= 0 && m.y + m.height <= 760, m); check('old level kept', /Lv\.6 灵魂书友/.test(await p.locator('.pet-menu').innerText())); await p.keyboard.press('Escape');
    await menu(p, 'Lv.'); await pass(p, 600); check('fifteen charms, six open', await p.locator('.pet-charm-pick').count() === 15 && await p.locator('.pet-charm-pick:not(:disabled)').count() === 6 && await p.locator('.pet-charm .is-halo').count() === 1); await shot(p, 'levels'); await ctx.close();
    const two = await open('2027-04-22T14:00:00', { ...seed, 'pdftr.pet.bond': { ...old, v: 2, xp: 59, played: 0, charm: 'none' } }); const q = two.p; await menu(q, '猜拳'); await q.locator('.pet-play').getByText('石头', { exact: true }).click(); await pass(q, 900);
    check('a game that raises the level says so', /Lv\.2「有点熟了」/.test(await q.locator('.toasts').innerText()) && await q.locator('.pet-charm .is-sprout').count() === 1);
    for (let i = 0; i < 14; i++) { await q.locator('.pet-play').getByText('布', { exact: true }).click(); await pass(q, 650); } check('games add ten a day at most', (await q.evaluate(() => JSON.parse(localStorage.getItem('pdftr.pet.bond')).xp)) === 69); await two.ctx.close(); }

  { const { p, ctx } = await open('2027-04-22T14:00:00', { 'pdftr.pet.album': '{broken', 'pdftr.pet.presence': 'quiet' }); await active(p); await pass(p, 5000); check('quiet: says nothing, damaged notebook starts over', (await say(p)) === ''); await ctx.close(); }
  { const { p, ctx } = await open('2027-04-22T14:00:00', { 'pdftr.pet.album': { hello: '2027-04-22' } }, { width: 900, height: 520 }); for (const m of ['书签', '日记', '翻牌']) { await menu(p, m); await p.waitForTimeout(250); await pass(p, 300); const r = await p.locator('.pet-play').boundingBox(); check(`small window: ${m} fits`, r.y >= 0 && r.x >= 0 && r.x + r.width <= 900, r); await p.keyboard.press('Escape'); } await shot(p, 'small'); await ctx.close(); }
  console.log(errs.length ? 'errors: ' + [...new Set(errs)].join('\n') : 'no page errors'); console.log(bad, 'bad'); await b.close(); process.exit(bad || errs.length ? 1 : 0);
})();
