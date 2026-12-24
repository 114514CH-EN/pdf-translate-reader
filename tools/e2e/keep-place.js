// Does the reader stay where they are? Opening, zoom, view switches, edit mode, resizing, jumps.
//   node tools/e2e/keep-place.js http://127.0.0.1:8780 <long doc: id title> <short doc: id title>
// The long document needs 220+ pages, both must not hold anything you need: positions are overwritten.
const { chromium } = require('playwright');
const [B = 'http://127.0.0.1:8780', LONG = '5', LONG_T = 'long300', SHORT = '1', SHORT_T = 'fourier'] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch(); let bad = 0; const errs = [];
  const mk = async (ui = '/') => {
    const ctx = await b.newContext({ viewport: { width: 1500, height: 900 } }); await ctx.route('**/api/pet/state', (r) => r.fulfill({ json: { rev: 0, keys: {} } })); const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(e.message.slice(0, 200)));
    p.on('response', r => { if (r.status() >= 400 && !/summary/.test(r.url())) errs.push(r.status() + ' ' + r.url()); });
    await p.goto(B + ui); await p.evaluate((ids) => localStorage.setItem('pdftr.openTabs', ids), JSON.stringify([SHORT, LONG])); await p.reload(); await p.waitForTimeout(1800);
    return { ctx, p, c: await ctx.newCDPSession(p) };
  };
  const setPos = (p, id, page, frac) => p.evaluate(([id, page, frac]) => fetch(`/api/documents/${id}/position`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page, frac }) }), [id, page, frac]);
  const saved = (p, id) => p.evaluate(async (id) => { const d = await (await fetch('/api/documents/' + id)).json(); return `${d.last_page}@${Math.round((d.last_frac || 0) * 100)}`; }, id);
  const spot = (p) => p.evaluate(() => { const f = (s) => { const c = [...document.querySelectorAll(s)].find(x => x.offsetParent); if (!c) return '-'; const r = c.getBoundingClientRect(); for (const el of c.querySelectorAll('[data-page-no]')) { const q = el.getBoundingClientRect(); if (q.height && q.bottom > r.top + 2) return `${el.dataset.pageNo}@${Math.round((r.top - q.top) / q.height * 100)}`; } }; return `${f('.pane-left .pdf-pane, .pane-left .translation-pane')}|${f('.pane-right .translation-pane, .pane-right .flow-view')}`; });
  const tab = (p, t) => p.locator('.doc-tab', { hasText: t }).first().click();
  const check = (n, got, re) => { const ok = re.test(got); if (!ok) bad++; console.log(ok ? 'ok ' : 'BAD', n.padEnd(34), got); };

  { const { p, ctx } = await mk(); await tab(p, SHORT_T); await p.waitForTimeout(1200); await setPos(p, LONG, 40, 0.5); await setPos(p, SHORT, 2, 0.3);
    for (let k = 0; k < 5; k++) { await tab(p, LONG_T); await p.waitForTimeout(90); await tab(p, SHORT_T); await p.waitForTimeout(90); }
    await p.waitForTimeout(2500); check('flip tabs fast, end on fourier', await spot(p), /^[12]@/); 
    check('  long300 place not overwritten', await saved(p, LONG), /^40@50/);
    await tab(p, LONG_T); await p.waitForTimeout(2500); check('  then long300', await spot(p), /^40@50\|40@50/); await ctx.close(); }

  { const { p, ctx, c } = await mk(); await tab(p, SHORT_T); await p.waitForTimeout(1200); await setPos(p, LONG, 120, 0.25); await c.send('Emulation.setCPUThrottlingRate', { rate: 8 });
    await tab(p, LONG_T); await p.waitForTimeout(350); await p.reload(); await c.send('Emulation.setCPUThrottlingRate', { rate: 1 }); await p.waitForTimeout(300);
    check('closed before it had loaded', await saved(p, LONG), /^120@2[45]/); await p.waitForTimeout(3500); check('  reopened', await spot(p), /^120@2[45]/); await ctx.close(); }

  { const { p, ctx, c } = await mk(); await tab(p, SHORT_T); await p.waitForTimeout(1200); await setPos(p, LONG, 120, 0.25); await c.send('Emulation.setCPUThrottlingRate', { rate: 8 });
    await p.mouse.move(1000, 500); await tab(p, LONG_T); await p.mouse.move(1000, 500); for (let k = 0; k < 6; k++) { await p.mouse.wheel(0, 300); await p.waitForTimeout(80); }
    await c.send('Emulation.setCPUThrottlingRate', { rate: 1 }); await p.waitForTimeout(3000); const s = await spot(p); const [l, r] = s.split('|'); check('scrolled while loading: aligned', s + (l === r ? ' same' : ' DIFFERENT'), / same/); await ctx.close(); }

  { const { p, ctx } = await mk(); await tab(p, SHORT_T); await p.waitForTimeout(1200); await setPos(p, LONG, 1, 0); await tab(p, LONG_T); await p.waitForTimeout(2200); await p.mouse.click(900, 500); 
    const i = p.locator('.toolbar input').first(); await i.fill('200'); await i.press('Enter'); for (let k = 0; k < 8; k++) { await p.mouse.wheel(0, 120); await p.waitForTimeout(30); }
    await p.mouse.move(900, 500); await p.mouse.wheel(0, 900); await p.waitForTimeout(250); const s1 = await spot(p); await p.waitForTimeout(1500); check('wheel right after a jump holds', s1 === await spot(p) ? 'steady ' + s1 : `${s1} -> ${await spot(p)}`, /^steady/);
    for (let k = 0; k < 10; k++) { await p.locator('.toolbar button[aria-label="下一页"], .toolbar button[title*="下一页"]').first().click(); await p.waitForTimeout(40); }
    await p.waitForTimeout(1200); check('ten quick next-page clicks', await spot(p), /^21[0-3]@-1\|21[0-3]@-1/);
    await p.keyboard.press('p'); await p.waitForTimeout(800); await p.locator('.thumb[data-thumb="215"]').scrollIntoViewIfNeeded(); await p.locator('.thumb[data-thumb="215"]').click(); await p.waitForTimeout(900);
    const before = await spot(p); await p.mouse.move(900, 500); for (let k = 0; k < 3; k++) { await p.mouse.wheel(0, 180); await p.waitForTimeout(80); } await p.waitForTimeout(400); const mid = await spot(p);
    await i.fill('30'); await i.press('Enter'); await p.waitForTimeout(1200); await p.keyboard.press('Alt+ArrowLeft'); await p.waitForTimeout(1200); check('jump back to the exact spot', `${mid} -> ${await spot(p)}`, new RegExp(`-> ${mid.split('|')[0].replace('@', '@')}`));
    await p.keyboard.press('p'); await ctx.close(); }

  { const { p, ctx } = await mk(); await tab(p, SHORT_T); await p.waitForTimeout(1200); await setPos(p, LONG, 80, 0.4); await tab(p, LONG_T); await p.waitForTimeout(2500);
    await p.locator('.toolbar button[title^="编辑原文和译文"]').click(); await p.waitForTimeout(1800); check('enter edit mode', await spot(p), /^80@(39|4[01])\|80@(39|4[01])/);
    await p.keyboard.press('Escape'); const done = p.locator('.toolbar').getByText(/完成|退出编辑/).first(); if (await done.count()) await done.click(); await p.waitForTimeout(1800); check('leave edit mode', await spot(p), /^80@(39|4[01])\|80@(39|4[01])/); await ctx.close(); }

  { const { p, ctx } = await mk(); await tab(p, SHORT_T); await p.waitForTimeout(1200); await setPos(p, LONG, 80, 0.4); await tab(p, LONG_T); await p.waitForTimeout(2500); await p.locator('.home-tab').click(); await p.waitForTimeout(1200); await tab(p, LONG_T); await p.waitForTimeout(1200); check('home and back', await spot(p), /^80@40\|80@40/); await ctx.close(); }

  { const { p, ctx } = await mk('/pet'); await tab(p, SHORT_T); await p.waitForTimeout(1200); await setPos(p, LONG, 80, 0.4); await tab(p, LONG_T); await p.waitForTimeout(2500); check('pet UI restore', await spot(p), /^80@40\|80@40/);
    for (let k = 0; k < 20; k++) { await p.locator('.toolbar button[title*="放大"]').first().click(); await p.waitForTimeout(30); await p.locator('.toolbar button[title*="缩小"]').first().click(); await p.waitForTimeout(30); } await p.waitForTimeout(800); check('40 zoom steps: no creep', await spot(p), /^80@40\|80@40/); await ctx.close(); }
  { const { p, ctx } = await mk(); await tab(p, SHORT_T); await p.waitForTimeout(1200); await setPos(p, LONG, 63, 0.57); await tab(p, LONG_T); await p.waitForTimeout(2500);
    const seg = (t) => p.locator('.toolbar').getByText(t, { exact: true }).first().click(); const at = /^(63@5[678]|-)\|(63@\d+|-)$/;
    for (const t of ['译文', '双栏', '原文', '双栏', '逐句对照', '译文', '双栏', '整页预览']) { await seg(t); await p.waitForTimeout(900); check('show ' + t, await spot(p), at); }
    for (const w of [1900, 1300, 1500]) { await p.setViewportSize({ width: w, height: 900 }); await p.waitForTimeout(900); check('window ' + w, await spot(p), at); }
    for (const k of ['p', 'p', 'f', 'Escape']) { await p.keyboard.press(k); await p.waitForTimeout(900); check('key ' + k, await spot(p), at); }
    await seg('译文'); await p.waitForTimeout(600); const box = await p.locator('.pane-right .translation-pane').boundingBox(); await p.mouse.move(box.x + 300, box.y + 300); for (let k = 0; k < 6; k++) { await p.mouse.wheel(0, 400); await p.waitForTimeout(60); } await p.waitForTimeout(1500);
    const was = (await spot(p)).slice(2); check('translation alone is remembered', `${was} / ${await saved(p, LONG)}`, /^(\d+)@\d+ \/ \1@/); await seg('双栏'); await ctx.close(); }
  console.log(errs.length ? 'errors: ' + [...new Set(errs)].join('\n') : 'no page errors'); console.log(bad, 'bad');
  await b.close();
  process.exit(bad || errs.length ? 1 : 0);
})();
