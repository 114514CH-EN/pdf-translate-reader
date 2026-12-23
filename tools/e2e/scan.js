// 扫描版 PDF: pages that are only pictures are read while one is reading, without losing the
// place; then translated, selected, searched. Stopping, going on, the offer, English, the pet.
//   node tools/e2e/scan.js http://127.0.0.1:8780 [screenshot folder]
// Makes its own scanned document and removes it again. The translation service must be a stand-in.
const { chromium } = require('playwright');
const [B = 'http://127.0.0.1:8780', SHOTS = ''] = process.argv.slice(2);

const PARAS = [
  'A narrow pulse has a wide spectrum, and a wide pulse has a narrow one. This holds for every kind of signal, from a radar echo to a spoken word.',
  'The energy of a signal is the same whether it is added up over time or over frequency. Nothing is lost on the way from one view to the other.',
  'Sampling takes a value at equal steps. If the steps are too far apart, high tones look like low ones, and no filter can tell them apart afterwards.',
  'A filter in front of the converter removes what cannot be represented. It has to act before the samples are taken, because later it is too late.',
];
const sheet = (n) => `<body style="margin:0;background:#f7f3e8;font:21px/1.5 'DejaVu Serif',serif;color:#1c1c1c"><div style="padding:90px 80px">
<h1 style="font-size:34px;margin:0 0 26px">${n}. Notes on signals</h1>${PARAS.map((_, i) => `<p style="margin:0 0 20px">${PARAS[(i + n) % 4]}</p>`).join('')}
<svg width="560" height="230"><path d="M30 10V200H540M30 30C120 160 260 186 530 194" fill="none" stroke="#333" stroke-width="3"/></svg></div></body>`;

/** Pages that are one JPEG each, written by hand. */
function pdf(jpegs, w, h) {
  const parts = []; let len = 0; const at = [];
  const put = (x) => { const b = Buffer.isBuffer(x) ? x : Buffer.from(x, 'latin1'); parts.push(b); len += b.length; };
  const obj = (n, ...body) => { at[n] = len; put(`${n} 0 obj\n`); body.forEach(put); put('\nendobj\n'); };
  put('%PDF-1.4\n'); obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${jpegs.length} /Kids [${jpegs.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  jpegs.forEach((j, i) => {
    const n = 3 + i * 3; const c = 'q 595 0 0 842 0 0 cm /I Do Q';
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${n + 1} 0 R /Resources << /XObject << /I ${n + 2} 0 R >> >> >>`);
    obj(n + 1, `<< /Length ${c.length} >>\nstream\n${c}\nendstream`);
    obj(n + 2, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${j.length} >>\nstream\n`, j, '\nendstream');
  });
  const x = len; put(`xref\n0 ${at.length}\n0000000000 65535 f \n${at.slice(1).map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${at.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`);
  return Buffer.concat(parts);
}

(async () => {
  const b = await chromium.launch(); let bad = 0; const errs = [];
  const check = (n, ok, got = '') => { if (!ok) bad++; console.log(ok ? 'ok ' : 'BAD', n, ok ? '' : JSON.stringify(got)); };
  const PAGES = 6; const jpegs = [];
  { const p = await b.newPage({ viewport: { width: 1000, height: 1415 }, deviceScaleFactor: 1.4 });
    for (let n = 1; n <= PAGES; n++) { await p.setContent(sheet(n)); jpegs.push(await p.screenshot({ type: 'jpeg', quality: 82 })); } await p.close(); }
  const file = { name: `Scanned notes ${Date.now() % 100000}.pdf`, mimeType: 'application/pdf', buffer: pdf(jpegs, 1400, 1981) };

  const open = async (url = '/', seed = {}) => {
    const ctx = await b.newContext({ viewport: { width: 1360, height: 860 } });
    await ctx.route('**/api/pet/state', (r) => r.fulfill({ json: { rev: 0, keys: {} } }));
    const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
    p.on('response', (r) => { if (r.status() >= 400 && !/summary/.test(r.url())) errs.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
    await p.addInitScript((s) => { if (sessionStorage.seeded) return; sessionStorage.seeded = '1'; for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, seed);
    await p.goto(B + url); await p.waitForTimeout(1800); return { ctx, p };
  };
  const get = (p, u, method = 'GET') => p.evaluate(([u, method]) => fetch(u, { method }).then((r) => r.json()), [u, method]);
  const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png` }); };
  const until = async (fn, ms = 90000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
  const place = (p, sel = '.pdf-pane') => p.evaluate((sel) => { const el = document.querySelector(sel); const top = el.getBoundingClientRect().top; for (const s of el.querySelectorAll('[data-page-no]')) { const r = s.getBoundingClientRect(); if (r.bottom > top + 2) return { page: Number(s.dataset.pageNo), frac: +((top - r.top) / r.height).toFixed(3) }; } return null; }, sel);
  const scan = (p) => get(p, `/api/documents/${id}/scan`);
  let id = 0;

  const { ctx, p } = await open('/');
  { // ---- importing: it starts by itself, and one can read meanwhile ----
    await p.locator('input[type=file]').first().setInputFiles(file); await p.locator('.scan-banner').waitFor({ timeout: 30000 });
    id = (await get(p, '/api/documents')).find((d) => file.name.startsWith(d.title)).id;
    check('says what it is doing', /识别扫描页/.test(await p.locator('.scan-banner').innerText()), await p.locator('.scan-banner').innerText());
    await p.locator('.pdf-page canvas').first().waitFor(); await p.evaluate(() => { window.__flash = 0; new MutationObserver(() => { if (/正在加载 PDF/.test(document.querySelector('.main')?.innerText ?? '')) window.__flash++; }).observe(document.querySelector('.main'), { childList: true, subtree: true, characterData: true }); });
    await p.locator('.pdf-pane').hover(); await p.mouse.wheel(0, 1500); await p.waitForTimeout(900); const before = await place(p);
    const first = await until(async () => { const s = await scan(p); return s.shown > 0 && s; }); check('the first pages come early', !!first && first.shown < PAGES, first);
    await p.waitForTimeout(2500); const after = await place(p); check('the place is kept', after.page === before.page && Math.abs(after.frac - before.frac) < 0.02, { before, after }); await shot(p, 'reading');
    const near = await until(async () => (await get(p, `/api/documents/${id}/pages/${before.page}/blocks`)).blocks.length); check('the page being read is among them', near > 3 && (await scan(p)).shown < PAGES, near);
    check('pages stay while it reads', (await p.evaluate((id) => fetch(`/api/documents/${id}/pages/1`, { method: 'DELETE' }).then((r) => r.status), id)) === 409); errs.length = 0;
    await p.getByText('识别好了').waitFor({ timeout: 120000 }); const end = await place(p); check('and to the end', end.page === before.page && Math.abs(end.frac - before.frac) < 0.02, { before, end });
    check('nothing was blanked out', (await p.evaluate(() => window.__flash)) === 0); await shot(p, 'done'); }

  { // ---- its text ----
    await p.waitForTimeout(1200); const layer = await p.locator(`.pdf-page[data-page-no="${(await place(p)).page}"] .textLayer`).innerText(); check('words lie under the picture, once', layer.split('Notes on signals').length <= 2 && layer.split('steps are too far').length === 2, layer.slice(0, 200));
    const pg = await get(p, `/api/documents/${id}/pages/2/blocks`); check('heading, paragraphs, figure', pg.blocks.filter((x) => x.type === 'heading').length === 1 && pg.blocks.filter((x) => x.type === 'paragraph').length === 4 && pg.figures.length === 1, [pg.blocks.map((x) => x.type), pg.figures.length]);
    const said = pg.blocks.filter((x) => x.type === 'paragraph').map((x) => x.text.replace(/\s+/g, ' ')); check('word for word', PARAS.every((t) => said.includes(t)), said); }

  { // ---- translated in its place ----
    await p.locator('.scan-banner').getByRole('button', { name: '翻译全文' }).click(); await p.waitForTimeout(700); const go = p.locator('.modal').getByRole('button', { name: /开始翻译/ }); if (await go.count()) await go.click();
    const done = await until(async () => { const d = (await get(p, '/api/documents')).find((d) => d.id === id); return d.blocks_total > 0 && d.blocks_done === d.blocks_total && d; }); check('translated', !!done, (await get(p, '/api/documents')).find((d) => d.id === id)); await p.waitForTimeout(2000); await shot(p, 'translated');
    check('no banner is left over', (await p.locator('.scan-banner').count()) === 0); }
  await ctx.close();

  { // ---- stop, offer, go on; in English; the pet ----
    const { ctx, p } = await open('/pet', { 'pdftr.lang': 'en' }); await get(p, `/api/documents/${id}`, 'DELETE').catch(() => 0); id = 0;
    await p.reload(); await p.waitForTimeout(1500); await p.locator('input[type=file]').first().setInputFiles({ ...file, name: `B ${file.name}` }); await p.locator('.scan-banner').waitFor({ timeout: 30000 }); id = (await get(p, '/api/documents')).find((d) => `B ${file.name}`.startsWith(d.title)).id;
    check('in English', /Read scanned pages/.test(await p.locator('.scan-banner').innerText()) && !/[\u4e00-\u9fff]/.test(await p.locator('.scan-banner').innerText()), await p.locator('.scan-banner').innerText());
    check('the pet shows it', !!(await until(async () => /Reading \d+\/6/.test(await p.locator('.pet-pill').innerText().catch(() => '')), 8000)), await p.locator('.pet-pill').innerText().catch(() => 'no pill')); await shot(p, 'pet');
    await p.locator('.scan-banner').getByRole('button', { name: 'Stop' }).click(); const s = await until(async () => { const s = await scan(p); return !['running', 'stopping'].includes(s.state) && s; }); check('stops', s.done < PAGES, s);
    await p.waitForTimeout(2500); const kept = (await p.locator('.scan-banner').count()) ? await p.locator('.scan-banner').innerText() : 'declined'; check('says how far it got', s.done ? new RegExp(`${s.done} of 6 pages`).test(kept) : kept === 'declined', kept); await shot(p, 'stopped');
    if (s.done) await p.locator('.scan-banner').getByRole('button', { name: 'Go on' }).click();
    else { await p.locator('[aria-label="More translation options"], [aria-label="更多翻译选项"]').first().click(); await p.locator('.menu').getByText('Read scanned pages').click(); }
    await p.locator('.scan-banner').getByText('Done reading').waitFor({ timeout: 120000 }); check('goes on to the end', (await scan(p)).done === PAGES); await shot(p, 'english');
    await p.locator('.scan-banner').getByRole('button', { name: 'Close' }).click(); await p.waitForTimeout(300); check('and can be put away', (await p.locator('.scan-banner').count()) === 0);
    await p.reload(); await p.waitForTimeout(2500); check('it does not come back', (await p.locator('.scan-banner').count()) === 0);
    await get(p, `/api/documents/${id}`, 'DELETE').catch(() => 0); await ctx.close(); }

  check('no errors', errs.length === 0, errs.slice(0, 6)); console.log(bad ? `${bad} BAD` : 'all ok'); await b.close(); process.exit(bad ? 1 : 0);
})();
