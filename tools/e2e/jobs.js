// 翻译任务: a translation goes on when its document is left. Its tab shows how far it is, coming
// back picks it up, and a word is said when it ends elsewhere. Also: table cells and points at
// the margin stand where the original has them, whatever the theme.
//   node tools/e2e/jobs.js http://127.0.0.1:8780 [screenshot folder] [stand-in model]
// Uploads the made-up plan of the backend tests twice and removes it again. The assistant must be
// set up with the stand-in model, which answers slowly after POST /mode/slow.
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const [B = 'http://127.0.0.1:8780', SHOTS = '', MODEL = 'http://127.0.0.1:8790', PLAN = path.join(__dirname, '../../backend/tests/data/garden-plan.pdf')] = process.argv.slice(2);

(async () => {
  const b = await chromium.launch(); let bad = 0; const errs = [];
  const check = (n, ok, got = '') => { if (!ok) bad++; console.log(ok ? 'ok ' : 'BAD', n, ok ? '' : JSON.stringify(got)); };
  const ctx = await b.newContext({ viewport: { width: 1500, height: 950 } });
  await ctx.route('**/api/pet/state', (r) => r.fulfill({ json: { rev: 0, keys: {} } }));
  const upload = async (name) => String((await (await ctx.request.post(`${B}/api/documents`, { multipart: { file: { name, mimeType: 'application/pdf', buffer: fs.readFileSync(PLAN) } } })).json()).doc_id);
  const one = await upload('Garden one.pdf'); const two = await upload('Garden two.pdf');
  const get = async (u) => (await ctx.request.get(B + u)).json();
  const until = async (f, ms = 40000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 200)); } };
  try {
    await ctx.request.post(`${MODEL}/mode/slow`);
    const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('response', (r) => { if (r.status() >= 400 && !/summary/.test(r.url())) errs.push(`${r.status()} ${r.url()}`); });
    await p.addInitScript(([x, y]) => { if (!localStorage.getItem('pdftr.openTabs')) localStorage.setItem('pdftr.openTabs', JSON.stringify([x, y])); localStorage.setItem('pdftr.update.checked', String(Date.now())); localStorage.setItem('pdftr.skipEstimate', '1'); }, [one, two]);
    await p.goto(B); await p.waitForTimeout(1500);
    const shot = async (n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/jobs-${n}.png` }); };
    const tab = (t) => p.locator('.doc-tab', { hasText: t });
    const done = async () => Number(/(\d+)%/.exec(await p.locator('.progress-label').innerText().catch(() => ''))?.[1] ?? -1);

    // ---- leave while it is translated, and come back ----
    await tab('Garden one').click(); await p.waitForTimeout(900);
    await p.locator('.sidebar button', { hasText: '目录' }).first().click(); await p.waitForTimeout(500);
    check('the outline is in the original before', (await p.locator('.ol-item').count()) > 3 && !(await p.locator('.ol-item-zh').count()), await p.locator('.ol-tab').innerText().catch(() => ''));
    await p.locator('.toolbar .btn-primary', { hasText: '翻译全文' }).first().click();
    await until(async () => (await p.locator('.jobs-banner .jobs-counts').innerText().catch(() => '')).match(/^[1-9]\d*\/\d+/));
    await tab('Garden two').click(); await p.waitForTimeout(1800);
    check('another document has no bar of its own', (await p.locator('.jobs-banner').count()) === 0);
    const w = await tab('Garden one').locator('.doc-tab-work > i').evaluate((e) => parseFloat(e.style.width)).catch(() => -1);
    check('the tab shows how far it is', w >= 4 && w < 100, w); check('in words as well', /正在处理：\d+\/\d+/.test(await tab('Garden one').getAttribute('title')), await tab('Garden one').getAttribute('title')); await shot('tab');
    await tab('Garden one').click(); await p.waitForTimeout(900);
    const back = await p.locator('.jobs-banner .jobs-counts').innerText().catch(() => '');
    check('coming back picks the job up', /^\d+\/\d+/.test(back), back); const pct = await done(); await shot('back');
    check('which was still going', pct >= 0 && pct < 100, pct);
    // starting it again while it runs does not pay for it twice
    const jobs = await get('/api/jobs'); const again = await (await ctx.request.post(`${B}/api/translate`, { data: { doc_id: one, scope: 'doc' } })).json();
    check('it is not started twice', jobs.length === 1 && String(again.job_id) === String(jobs[0].id), { jobs, again });
    check('the page fills to the end', (await until(async () => (await done()) === 100)) === true, await done());
    await p.waitForTimeout(700);
    check('and shows it', (await p.locator('.translation-pane .abs-page-loading').count()) === 0 && /已完成/.test(await p.locator('.jobs-banner').innerText()), await p.locator('.jobs-banner').innerText().catch(() => ''));
    check('the outline has the translated headings', (await p.locator('.ol-item-zh').count()) > 3); await shot('done');

    // ---- it ends while another document is open ----
    await p.locator('.jobs-banner button', { hasText: '关闭' }).click();
    await tab('Garden two').click(); await p.waitForTimeout(700);
    await p.locator('.toolbar .btn-primary', { hasText: '翻译全文' }).first().click(); await p.waitForTimeout(500);
    await tab('Garden one').click();
    const word = p.locator('.toast', { hasText: '「Garden two」翻译好了' });
    check('a word when it is done', !!(await until(async () => (await word.count()) === 1))); await shot('toast');
    check('and the tab is as before', (await until(async () => (await p.locator('.doc-tab-work').count()) === 0)) === true);
    await word.locator('button', { hasText: '打开' }).click(); await p.waitForTimeout(1200);
    check('it leads there', /Garden two/.test(await p.locator('.doc-tab.active').innerText()) && (await done()) === 100, await done());

    // ---- a table looks like the original's, in every theme ----
    await p.locator('.jobs-banner button', { hasText: '关闭' }).click().catch(() => {});
    const page = await get(`/api/documents/${two}/pages/1/blocks`); const cells = page.blocks.find((x) => x.type === 'table').meta.cells;
    check('cells know font and line', cells.every((c) => c.font && c.base > 10), cells[0]);
    const look = () => p.evaluate(() => {
      const zoom = document.querySelector('.translation-pane .abs-page').getBoundingClientRect().width / 595;
      const top = document.querySelector('.translation-pane .abs-page').getBoundingClientRect().top;
      return [...document.querySelectorAll('.translation-pane .abs-cell')].map((e) => {
        const mark = document.createElement('span'); mark.style.cssText = 'display:inline-block;width:0;height:0'; e.prepend(mark);
        const at = mark.getBoundingClientRect().bottom; mark.remove();
        return { y: (at - top) / zoom, font: getComputedStyle(e).fontFamily, text: e.textContent };
      });
    });
    for (const theme of ['light', 'blueprint', 'pixel']) {
      await p.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme); await p.waitForTimeout(300);
      const got = await look(); const off = got.map((g, i) => Math.abs(g.y - (cells[i].bbox[1] + cells[i].base)));
      check(`${theme}: cells stand on the line of the original`, got.length === cells.length && Math.max(...off) < 0.8, off);
      check(`${theme}: in the font of the document`, got.every((g) => /helvet/i.test(g.font) && !/Bahnschrift|pixel/i.test(g.font)), got[0]);
      if (SHOTS) await p.locator('.translation-pane').screenshot({ path: `${SHOTS}/jobs-table-${theme}.png` });
    }
    const pts = page.blocks.find((x) => /points/.test(x.text));
    const at = await p.locator(`.translation-pane [data-block-id="${pts.id}"] .abs-block-content`).evaluate((c) => getComputedStyle(c).textAlign);
    check('points stay at the right margin', at === 'right', at);
  } finally { await ctx.request.post(`${MODEL}/mode/ok`); for (const d of [one, two]) await ctx.request.delete(`${B}/api/documents/${d}`); }
  check('no errors', errs.length === 0, errs);
  await b.close(); console.log(bad ? `${bad} BAD` : 'all good'); process.exit(bad ? 1 : 0);
})();
