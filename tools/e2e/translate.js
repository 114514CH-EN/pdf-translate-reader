// 翻译: references stay as printed, formulas come at the size they are read at, gaps in a
// translation are offered for filling, and only they are translated.
//   node tools/e2e/translate.js http://127.0.0.1:8780 [screenshot folder] [paper.pdf]
// Uploads the made-up paper of the backend tests and removes it again. The assistant must be
// set up with a stand-in model.
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const [B = 'http://127.0.0.1:8780', SHOTS = '', PAPER = path.join(__dirname, '../../backend/tests/data/sample-paper.pdf')] = process.argv.slice(2);

(async () => {
  const b = await chromium.launch(); let bad = 0; const errs = [];
  const check = (n, ok, got = '') => { if (!ok) bad++; console.log(ok ? 'ok ' : 'BAD', n, ok ? '' : JSON.stringify(got)); };
  const ctx = await b.newContext({ viewport: { width: 1500, height: 950 } });
  await ctx.route('**/api/pet/state', (r) => r.fulfill({ json: { rev: 0, keys: {} } }));
  const up = await ctx.request.post(`${B}/api/documents`, { multipart: { file: { name: 'Made-up paper.pdf', mimeType: 'application/pdf', buffer: fs.readFileSync(PAPER) } } });
  const doc = String((await up.json()).doc_id);
  const get = async (u) => (await ctx.request.get(B + u)).json();
  try {
    const before = await get(`/api/documents/${doc}/translate-estimate?missing=true`);
    check('nothing is translated yet', before.translated === 0 && before.blocks > 5, before);
    await ctx.request.post(`${B}/api/translate`, { data: { doc_id: doc, scope: 'doc' } });
    for (let i = 0; i < 60; i++) { if ((await get(`/api/documents/${doc}/translate-estimate?missing=true`)).blocks === 0) break; await new Promise((r) => setTimeout(r, 500)); }
    const after = await get(`/api/documents/${doc}/translate-estimate?missing=true`);
    check('every block has a translation', after.blocks === 0 && after.translated > 10, after);

    const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('response', (r) => { if (r.status() >= 400 && !/summary/.test(r.url())) errs.push(`${r.status()} ${r.url()}`); });
    await p.addInitScript((d) => { localStorage.setItem('pdftr.openTabs', JSON.stringify([d])); localStorage.setItem('pdftr.update.checked', String(Date.now())); localStorage.removeItem('pdftr.skipEstimate'); }, doc);
    await p.goto(B); await p.waitForTimeout(2500);
    const shot = async (n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/tr-${n}.png` }); };
    check('no banner when nothing is missing', (await p.locator('.missing-banner').count()) === 0);

    // ---- formulas and references ----
    const pics = await p.evaluate(() => [...document.querySelectorAll('.translation-pane .orig-crop, .translation-pane .inline-formula')].map((e) => getComputedStyle(e).backgroundImage));
    const sharp = pics.length ? /url\("([^"]*[?&]s=[\d.]+)"\)/.exec(pics[0])?.[1] : null;
    check('formulas are cut from a page drawn at their size', !!sharp, pics.slice(0, 2));
    if (sharp) { const r = await ctx.request.get(sharp); check('and that picture is there', r.ok() && r.headers()['content-type'] === 'image/png', r.status()); }
    await p.locator('.translation-pane').evaluate((e) => { e.scrollTop = e.scrollHeight; }); await p.waitForTimeout(1500); await shot('refs');
    const kept = await p.locator('.translation-pane .abs-block.kept').count();
    check('references are shown as printed', kept >= 1, kept);
    await p.locator('button', { hasText: '逐句对照' }).first().click(); await p.waitForTimeout(1200);
    await p.locator('.translation-pane').evaluate((e) => { e.scrollTop = e.scrollHeight; }); await p.waitForTimeout(1200);
    check('and once in the paired view', (await p.locator('.flow-pair', { hasText: '参考文献，保持原文' }).count()) === kept, await p.locator('.flow-pair-meta').allInnerTexts()); await shot('pairs');
    await p.locator('button', { hasText: '整页预览' }).first().click(); await p.waitForTimeout(400);

    // ---- gaps ----
    const est = { ...after, blocks: 3, stale: 1, translated: 12, first_page: 2, lost: 0, cost: 0.004 };
    await p.route('**/translate-estimate?**missing=true**', (r) => r.fulfill({ json: est }));
    const sent = []; await p.route('**/api/translate', async (r) => { sent.push(r.request().postDataJSON()); await r.continue(); });
    await p.evaluate(() => window.dispatchEvent(new Event('pdftr:translations-changed'))); await p.waitForTimeout(1500);
    const said = await p.locator('.missing-banner').innerText().catch(() => '');
    check('says what is missing', /有 2 段没有译文，另有 1 段/.test(said) && /大约 \D0\.0040/.test(said), said); await shot('banner');
    await p.locator('.missing-banner button', { hasText: '不用' }).click(); await p.waitForTimeout(200);
    check('can be waved away', (await p.locator('.missing-banner').count()) === 0);
    await p.reload(); await p.waitForTimeout(2500); check('and stays away', (await p.locator('.missing-banner').count()) === 0);
    est.blocks = 4; await p.evaluate(() => window.dispatchEvent(new Event('pdftr:translations-changed'))); await p.waitForTimeout(1500);
    check('until something else is missing', (await p.locator('.missing-banner').count()) === 1);
    await p.locator('.missing-banner button', { hasText: '补译这些' }).click(); await p.waitForTimeout(1500);
    check('only what is missing is translated', sent.length === 1 && sent[0].only_missing === true && !sent[0].force, sent);

    // ---- 翻译全文 after the glossary changed: the cheap choice ----
    await p.locator('.jobs-banner button', { hasText: '关闭' }).click().catch(() => {}); await p.waitForTimeout(400);
    await p.unroute('**/translate-estimate?**missing=true**');
    await p.route('**/translate-estimate?**', (r) => r.fulfill({ json: { ...est, blocks: 14, stale: 12 } }));
    await p.locator('.toolbar .btn-primary', { hasText: '翻译全文' }).first().click(); await p.waitForTimeout(600);
    const few = p.locator('.modal button', { hasText: '只翻译没有译文的 2 个' });
    check('the estimate offers only the missing ones', (await few.count()) === 1, await p.locator('.modal').innerText().catch(() => '')); await shot('estimate');
    await few.click(); await p.waitForTimeout(800);
    check('and does just that', sent.length === 2 && sent[1].only_missing === true, sent);
  } finally { await ctx.request.delete(`${B}/api/documents/${doc}`); }
  check('no errors', errs.length === 0, errs);
  await b.close(); console.log(bad ? `${bad} BAD` : 'all good'); process.exit(bad ? 1 : 0);
})();
