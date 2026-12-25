// 课程: a folder becomes a course, weeks, sorting by hand, searching and asking across handouts,
// a shared glossary, notes with links back, the pet showing the way.
//   node tools/e2e/courses.js http://127.0.0.1:8780 [screenshot folder]
// Makes its own handouts and removes them again. The assistant must be set up with a stand-in
// model (提问 calls it twice); its answer should cite [2 p2].
const { chromium } = require('playwright');
const fs = require('fs'); const os = require('os'); const path = require('path');
const [B = 'http://127.0.0.1:8780', SHOTS = ''] = process.argv.slice(2);

/** A PDF of plain text pages, written by hand. */
function pdf(pages) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  pages.forEach((lines, i) => {
    const text = `BT /F1 12 Tf 72 760 Td 18 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ')} ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  });
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

(async () => {
  const b = await chromium.launch(); let bad = 0; const errs = [];
  const check = (n, ok, got = '') => { if (!ok) bad++; console.log(ok ? 'ok ' : 'BAD', n, ok ? '' : JSON.stringify(got)); };
  const tag = `T${Date.now() % 100000}`; const NAME = `Zebra signals ${tag}`;
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'course-')), NAME);
  const files = {
    'Week 1/Lecture 1 Spectra.pdf': [[`Spectra ${tag}`, 'A short pulse has a wide spectrum.']],
    'Week 2/Lecture 2 Sampling.pdf': [[`Sampling ${tag}`, 'Numbers are taken at equal steps in time.'], ['Zebrafolding', 'Too slow a rate makes high tones look low: zebrafolding.', 'Zebrafolding cannot be undone.']],
    'wk03/Lecture 3 Filters.pdf': [[`Filters ${tag}`, 'A filter in front of the converter prevents zebrafolding.']],
    'Outline.pdf': [[`Outline ${tag}`, 'The test covers three weeks.']],
    'Week 2/~$Lecture 2.pptx': null,
  };
  for (const [n, pages] of Object.entries(files)) { const f = path.join(dir, n); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, pages ? pdf(pages) : 'lock'); }
  const open = async (url = '/', seed = {}) => {
    const ctx = await b.newContext({ viewport: { width: 1320, height: 860 } }); await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: B });
    await ctx.route('**/api/pet/state', (r) => r.fulfill({ json: { rev: 0, keys: {} } }));
    const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('response', (r) => { if (r.status() >= 400 && !/summary/.test(r.url())) errs.push(`${r.status()} ${r.url()}`); });
    await p.addInitScript((seed) => { if (sessionStorage.seeded) return; sessionStorage.seeded = '1'; for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v); }, seed);
    await p.goto(B + url); await p.waitForTimeout(2200); return { ctx, p };
  };
  const get = (p, u) => p.evaluate((u) => fetch(u).then((r) => r.json()), u);
  const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png` }); };
  const docs = async (p) => (await get(p, '/api/documents')).filter((d) => d.course_id === course.id).sort((a, b) => a.title.localeCompare(b.title));
  let course = null;

  const { ctx, p } = await open('/');
  { // ---- a folder becomes a course ----
    await p.click('.home-tab'); await p.waitForTimeout(500); await p.getByRole('button', { name: '新建课程' }).click();
    await p.locator('.modal input[type=file]').setInputFiles(dir); await p.waitForTimeout(500);
    const said = await p.locator('.modal').innerText(); check('says what it understood', /找到 4 份/.test(said) && /第 1 周：1 份/.test(said) && /第 3 周：1 份/.test(said) && /没认出周数：1 份/.test(said), said);
    check('the folder names the course', (await p.locator('.modal input').first().inputValue()) === NAME); await shot(p, 'folder');
    await p.getByRole('button', { name: '导入 4 份' }).click(); await p.getByText('导入完成').waitFor({ timeout: 30000 }); check('all are in', /新导入 4 份$/.test(await p.locator('.lib-importing').innerText()), await p.locator('.lib-importing').innerText()); await p.locator('.lib-importing .link-btn').click(); await p.waitForTimeout(300);
    course = (await get(p, '/api/courses')).find((c) => c.name === NAME);
    check('week by week', (await p.locator('.home-week-head h3').allInnerTexts()).join() === '第 1 周,第 2 周,第 3 周,没有标周的', await p.locator('.home-week-head h3').allInnerTexts()); await shot(p, 'course');
    await p.getByRole('button', { name: '新建课程' }).click(); await p.locator('.modal input[type=file]').setInputFiles(dir); await p.waitForTimeout(500); check('knows the course', /会放进已有的/.test(await p.locator('.modal').innerText()));
    await p.getByRole('button', { name: '导入 4 份' }).click(); await p.getByText('导入完成').waitFor(); check('nothing comes twice', /已经有的 4 份/.test(await p.locator('.lib-importing').innerText()) && (await docs(p)).length === 4); await p.locator('.lib-importing .link-btn').click(); }

  { // ---- sorting by hand ----
    const card = (t) => p.locator('.home-card', { hasText: t });
    const drop = async (from, to) => { const dt = await p.evaluateHandle(() => new DataTransfer()); await from.dispatchEvent('dragstart', { dataTransfer: dt }); await to.dispatchEvent('dragover', { dataTransfer: dt }); await to.dispatchEvent('drop', { dataTransfer: dt }); await p.waitForTimeout(500); };
    await drop(card('Outline'), p.locator('.home-week', { hasText: '第 1 周' }).first()); check('a card dropped on a week', (await docs(p)).find((d) => d.title === 'Outline').week === 1, await docs(p));
    await p.getByRole('button', { name: '整理', exact: true }).click(); await card('Outline').click(); await card('Spectra').click(); await p.locator('.pick-bar select').nth(1).selectOption('5'); await p.waitForTimeout(500);
    check('several at once', (await docs(p)).filter((d) => d.week === 5).length === 2); await p.locator('.pick-bar select').nth(1).selectOption('none'); await p.waitForTimeout(400);
    await p.getByRole('button', { name: '完成' }).click();
    const outside = await p.locator('.shelf-tabs button').allInnerTexts(); check('the tabs count', outside.some((t) => t.includes(NAME) && /4$/.test(t.trim())), outside);
    await p.getByRole('button', { name: '课程设置' }).click(); await p.locator('.modal input[type=date]').fill('2026-09-30'); await p.getByRole('button', { name: '保存' }).click(); await p.waitForTimeout(500);
    check('weeks get their dates', /10-05 至 10-11/.test(await p.locator('.home-week', { hasText: '第 2 周' }).first().innerText()), await p.locator('.home-week-head').allInnerTexts()); }

  { // ---- searching ----
    await p.getByRole('button', { name: '搜索这门课' }).click(); await p.locator('.lib-top input').fill('zebrafolding'); await p.waitForTimeout(800);
    check('found in two handouts', /2 份文档，4 处/.test(await p.locator('.lib-sum').innerText()), await p.locator('.lib-sum').innerText()); await shot(p, 'search');
    await p.locator('.lib-hit').first().click(); await p.waitForTimeout(2600);
    check('a hit opens its document at the page', /Lecture 2/.test(await p.locator('.doc-tab.active').innerText()) && (await p.locator('.statusbar').innerText()).includes('第 2 页') && await p.locator('.lib-window').count() === 0, await p.locator('.statusbar').innerText());
    await p.keyboard.press('Control+k'); await p.waitForTimeout(500); check('Ctrl+K brings the results back', (await p.locator('.lib-top input').inputValue()) === 'zebrafolding' && await p.locator('.lib-hit').count() >= 2, await p.locator('.lib-hit').count()); }

  { // ---- asking ----
    await p.getByRole('tab', { name: '提问' }).click(); await p.locator('.lib-top input').fill('zebrafolding 在哪几讲出现过？'); await p.keyboard.press('Enter'); await p.locator('.lib-answer .page-ref.is-doc').first().waitFor({ timeout: 15000 }); await p.waitForTimeout(700); await shot(p, 'ask');
    const ref = await p.locator('.lib-answer .page-ref.is-doc').first().innerText(); check('the answer names handout and page', /Lecture \d.*\s*p\d/.test(ref), ref);
    await p.keyboard.press('Escape'); await p.keyboard.press('Control+k'); await p.waitForTimeout(400); check('the conversation is kept', await p.locator('.lib-question').count() === 1);
    await p.locator('.lib-answer .page-ref.is-doc').last().click(); await p.waitForTimeout(1500); check('and leads there', await p.locator('.lib-window').count() === 0); }

  const all = await docs(p); const two = all.find((d) => /Sampling/.test(d.title)); const three = all.find((d) => /Filters/.test(d.title));
  { // ---- a glossary of the course ----
    await p.evaluate((d) => fetch('/api/glossary', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc_id: d, src_term: 'zebrafolding', tgt_term: '斑马折叠', status: 'approved' }) }), two.id);
    await p.locator('.doc-tab', { hasText: 'Lecture 2' }).click(); await p.locator('.sidebar-tab', { hasText: '术语库' }).click(); await p.waitForTimeout(500); await p.getByRole('button', { name: '课程', exact: true }).first().click(); await p.waitForTimeout(500);
    const other = await get(p, `/api/glossary?doc_id=${three.id}`); check('a term shared with the course', other.some((t) => t.src_term === 'zebrafolding' && t.scope === 'course'), other); }

  { // ---- notes ----
    await p.evaluate((d) => fetch('/api/highlights', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc_id: d, page_no: 2, pane: 'src', rects: [[72, 90, 300, 104]], text: 'Zebrafolding cannot be undone.', note: '回不去' }) }), two.id);
    await p.click('.home-tab'); await p.waitForTimeout(600); await p.locator('.home-week', { hasText: '第 2 周' }).first().getByText('导出这周的笔记').click(); await p.locator('.lib-notes', { hasText: '回不去' }).waitFor(); await shot(p, 'notes');
    await p.getByRole('button', { name: '复制', exact: true }).click(); await p.waitForTimeout(300); const md = await p.evaluate(() => navigator.clipboard.readText());
    const link = /\]\((http[^)]+\?doc=\d+&page=2)\)/.exec(md); check('the page is a link back', !!link && md.includes('## 原文件'), md);
    const [zip] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: '下载，连同原文件' }).click()]); check('with the source files', zip.suggestedFilename() === `${NAME} 第 2 周.zip`, zip.suggestedFilename());
    await p.keyboard.press('Escape');
    if (link) { const { ctx: c2, p: q } = await open(link[1].slice(B.length)); await q.waitForTimeout(1200); check('the link opens the page', /Lecture 2/.test(await q.locator('.doc-tab.active').innerText()) && (await q.locator('.statusbar').innerText()).includes('第 2 页') && !q.url().includes('doc='), [q.url(), await q.locator('.statusbar').innerText()]); await c2.close(); } }

  { // ---- the pet shows the way ----
    const { ctx: c3, p: q } = await open('/pet', { 'pdftr.openTabs': JSON.stringify([String(three.id)]), 'pdftr.pet.appearance': JSON.stringify({ kind: 'builtin', url: '/pet/page.svg', size: 96, faces: 'front', poses: {}, tint: 'white' }), 'pdftr.pet.album': JSON.stringify({ hello: '2020-01-01', dress: false }), 'pdftr.pet.tips': 'off' });
    await q.waitForTimeout(1200); const y0 = (await q.locator('.pet').boundingBox()).y; await q.keyboard.press('Control+k'); await q.locator('.lib-top input').fill('cannot be undone'); await q.locator('.lib-hit').first().waitFor(); await q.locator('.lib-hit').first().click();
    let up = 0; for (let i = 0; i < 40 && !up; i++) { await q.waitForTimeout(150); const y = (await q.locator('.pet').boundingBox()).y; if (y < y0 - 60) up = y; } check('it goes to the place that was found', up > 0, y0); await shot(q, 'pet'); await c3.close(); }

  await p.evaluate(async ([ids, c]) => { for (const i of ids) await fetch(`/api/documents/${i}`, { method: 'DELETE' }); await fetch(`/api/library/chat?course_id=${c}`, { method: 'DELETE' }); await fetch(`/api/courses/${c}`, { method: 'DELETE' }); const g = await fetch('/api/glossary').then((r) => r.json()); for (const t of g.filter((t) => t.src_term === 'zebrafolding')) await fetch(`/api/glossary/${t.id}`, { method: 'DELETE' }); }, [all.map((d) => d.id), course.id]);
  await ctx.close(); fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  check('no errors', !errs.length, errs);
  await b.close(); console.log(bad ? `${bad} BAD` : 'all ok'); process.exit(bad ? 1 : 0);
})();
