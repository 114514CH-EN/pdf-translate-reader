// 目录: every entry leads to its heading — also in a document with bookmarks of its own, where
// several sections stand on one page — is marked once one is there, and has its translation.
//   node tools/e2e/outline.js http://127.0.0.1:8780 [screenshot folder]
// Uploads the made-up garden book of the backend tests, translates it with the stand-in model
// and removes it again.
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const [B = 'http://127.0.0.1:8780', SHOTS = '', BOOK = path.join(__dirname, '../../backend/tests/data/garden-book.pdf')] = process.argv.slice(2);

(async () => {
  const b = await chromium.launch(); let bad = 0; const errs = [];
  const check = (n, ok, got = '') => { if (!ok) bad++; console.log(ok ? 'ok ' : 'BAD', n, ok ? '' : JSON.stringify(got)); };
  const ctx = await b.newContext({ viewport: { width: 1500, height: 950 } });
  await ctx.route('**/api/pet/state', (r) => r.fulfill({ json: { rev: 0, keys: {} } }));
  const doc = String((await (await ctx.request.post(`${B}/api/documents`, { multipart: { file: { name: 'Garden book.pdf', mimeType: 'application/pdf', buffer: fs.readFileSync(BOOK) } } })).json()).doc_id);
  try {
    const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('response', (r) => { if (r.status() >= 400 && !/summary/.test(r.url())) errs.push(`${r.status()} ${r.url()}`); });
    await p.addInitScript((d) => { localStorage.setItem('pdftr.openTabs', JSON.stringify([d])); localStorage.setItem('pdftr.update.checked', String(Date.now())); localStorage.setItem('pdftr.skipEstimate', '1'); }, doc);
    await p.goto(B); await p.waitForTimeout(1200); await p.locator('.doc-tab', { hasText: 'Garden book' }).click(); await p.waitForTimeout(1200);
    await p.locator('.sidebar button', { hasText: '目录' }).first().click(); await p.waitForTimeout(600);
    const outline = async () => (await (await ctx.request.get(`${B}/api/documents/${doc}/paper-index`)).json()).outline;
    let list = await outline(); const items = p.locator('.ol-list .ol-item');
    check('all sections are listed', (await items.count()) === 12, await items.count());

    // ---- translated: both languages, without opening the document again ----
    await p.locator('.toolbar .btn-primary', { hasText: '翻译全文' }).first().click();
    await p.waitForFunction(() => document.querySelectorAll('.ol-item-zh').length === 12, null, { timeout: 40000 }).catch(() => {});
    check('every section has its translation', (await p.locator('.ol-item-zh').count()) === 12, await p.locator('.ol-item-zh').count());
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/outline.png` });
    await p.locator('.jobs-banner button', { hasText: '关闭' }).click().catch(() => {});

    /** where the heading is in the pane that is read, and how far that pane can still go */
    const where = (id) => p.evaluate((id) => {
      const pane = [...document.querySelectorAll('.pane:not([aria-hidden]) .translation-pane, .pane:not([aria-hidden]) .pdf-pane')].at(-1);
      const el = pane.querySelector(`[data-block-id="${id}"]`); const box = pane.getBoundingClientRect(); if (!el) return { missing: true };
      const r = el.getBoundingClientRect(); return { top: Math.round(r.top - box.top), left: Math.round(r.left - box.left), h: box.height, w: box.width, end: pane.scrollHeight - pane.scrollTop - pane.clientHeight < 40 };
    }, id);
    const round = async (name, ok) => {
      const wrong = [];
      for (const i of [1, 0, 2, 4, 3, 1, 7, 6, 9, 10, 8, 11, 5]) {
        await items.nth(i).click(); await p.waitForTimeout(480);
        const at = await where(list[i].block_id); const here = await p.locator('.ol-item.here .ol-item-text').allInnerTexts();
        if (at.missing || !ok(at) || here.length !== 1 || !here[0].startsWith(list[i].title)) wrong.push({ i, title: list[i].title, at, here });
      }
      check(`${name}: each entry leads to its heading and is marked`, wrong.length === 0, wrong.slice(0, 3));
    };
    const near = (at) => at.top > -4 && (at.top < 0.25 * at.h || at.end);
    const seen = (at) => at.top > -4 && at.top < at.h && at.left >= 0 && at.left < at.w;
    const seg = async (t) => { await p.locator('.toolbar').getByText(t, { exact: true }).first().click(); await p.waitForTimeout(900); };
    await round('双栏', near);
    await seg('原文'); await round('原文', near);
    await seg('译文'); await round('译文', near);
    await seg('双栏'); await seg('逐句对照'); await round('逐句对照', near); await seg('整页预览');
    // turning pages: one page (two with 双栏) to the screen, and the book
    const turn = () => p.locator('.toolbar button', { hasText: '翻页' }).first().click();
    await turn(); await p.waitForTimeout(900); await round('翻页', seen);
    await seg('译文'); await seg('逐句对照'); await p.waitForTimeout(900); await round('翻页看书', seen);
    await turn(); await seg('整页预览'); await seg('双栏');
    // small enough for a whole page on the screen: nothing to scroll, but the heading lights up
    for (let k = 0; k < 9; k++) { await p.locator('.toolbar button[title*="缩小"]').first().click(); await p.waitForTimeout(40); }
    await p.waitForTimeout(500); await round('whole pages', seen);
    await items.nth(3).click(); await p.waitForTimeout(420);
    if (SHOTS) { await items.nth(8).hover(); await p.waitForTimeout(300); await p.locator('.sidebar').screenshot({ path: `${SHOTS}/outline-hover.png` }); await items.nth(3).click(); await p.waitForTimeout(420); }
    check('the heading lights up', (await p.locator(`.translation-pane [data-block-id="${list[3].block_id}"].flash`).count()) === 1);

    // ---- scrolling on moves the mark ----
    await p.locator('.toolbar button', { hasText: '适合宽度' }).first().click(); await p.waitForTimeout(700); await items.nth(0).click(); await p.waitForTimeout(500);
    for (let k = 0; k < 4; k++) { await p.locator('.toolbar button[title*="放大"]').first().click(); await p.waitForTimeout(60); } await p.waitForTimeout(500);
    const box = await p.locator('.translation-pane').boundingBox(); await p.mouse.move(box.x + 200, box.y + 300);
    await p.mouse.wheel(0, -4000); await p.waitForTimeout(400);
    const marks = new Set([await p.locator('.ol-item.here .ol-item-text').first().innerText().catch(() => '')]); for (let k = 0; k < 90; k++) { await p.mouse.wheel(0, 90); await p.waitForTimeout(70); marks.add(await p.locator('.ol-item.here .ol-item-text').first().innerText().catch(() => '')); }
    check('reading on marks one section after the other', marks.size === 12, [...marks]);
  } finally { await ctx.request.delete(`${B}/api/documents/${doc}`); }
  check('no errors', errs.length === 0, errs);
  await b.close(); console.log(bad ? `${bad} BAD` : 'all good'); process.exit(bad ? 1 : 0);
})();
