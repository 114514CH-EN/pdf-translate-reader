// 设置 and the top bar: everything saves itself, each service keeps its own key, what is looked for is
// found, documents are renamed, deleted and brought back, nothing happens behind an open window.
//   node tools/e2e/settings.js http://127.0.0.1:8780 [document id] [screenshot folder]
// Use a throw-away data folder with a stand-in model: it changes the settings and puts them back.
const { chromium } = require('playwright');
const [B = 'http://127.0.0.1:8780', DOC = '8', SHOTS = ''] = process.argv.slice(2);

(async () => {
  const b = await chromium.launch(); let bad = 0; const errs = [];
  const check = (n, ok, got = '') => { if (!ok) bad++; console.log(ok ? 'ok ' : 'BAD', n, ok ? '' : JSON.stringify(got)); };
  const json = async (path, init) => { const r = await fetch(B + path, init); return r.status === 204 ? null : r.json(); };
  const put = (path, body) => json(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const settings = () => json('/api/settings');
  const before = await settings();
  const open = async (path = '/pet', init = {}, routes) => {
    const ctx = await b.newContext({ viewport: { width: 1366, height: 820 } });
    await ctx.route('**/api/pet/state', (r) => r.fulfill({ json: { rev: 0, keys: {} } }));
    await ctx.route('**/api/update/check*', (r) => r.fulfill({ json: { current: '1.0.0', latest: '9.9.9', newer: true, notes: 'x', page: B, size: 1e7, can_install: false, packaged: false } }));
    if (routes) await routes(ctx);
    await ctx.addInitScript((kv) => { if (sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1'); for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); },
      { 'pdftr.openTabs': `["${DOC}"]`, 'pdftr.update.checked': String(Date.now()), 'pdftr.pet.tips': 'off', 'pdftr.pet.album': '{"hello":"2020-01-01","dress":false}', ...init });
    const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.setDefaultTimeout(8000);
    await p.goto(B + path); await p.locator('.top-tools').waitFor(); await p.waitForTimeout(1500);
    return p;
  };
  const gear = (p) => p.locator('.top-tools button').last().click();
  const page = (p, name) => p.locator('.settings-nav-btn').filter({ hasText: new RegExp(`^${name}$`) }).click();
  const until = async (fn, ms = 4000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v || Date.now() - t > ms) return v; await new Promise((r) => setTimeout(r, 120)); } };
  const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/settings-${n}.png` }); };

  try {
    await put('/api/settings', { ui: { ...before.ui, theme: 'eink', shortcuts: {} } });
    // ------------------------------------------------ everything saves itself
    let p = await open();
    await gear(p); await p.locator('.set-window').waitFor();
    check('ten pages in the pet edition', (await p.locator('.settings-nav-btn').count()) === 10, await p.locator('.settings-nav-btn').count());
    check('no 保存 button anywhere', (await p.locator('.set-window').getByRole('button', { name: /^保存/ }).count()) === 0);
    await page(p, '外观'); await p.getByRole('radio', { name: '护眼豆沙绿' }).click();
    check('a theme shows at once', await until(() => p.evaluate(() => document.documentElement.dataset.theme === 'mint')));
    check('…and is on the server', await until(async () => (await settings()).ui.theme === 'mint'));
    check('the window says so', await until(async () => /已保存/.test(await p.locator('.set-state').innerText())));
    check('page colours only where there are any', /没有可调的/.test(await p.locator('[data-row=paper]').innerText()));
    for (const [name, id, dark] of [['水墨宣纸', 'ink', 0], ['手帐拼贴', 'journal', 0], ['工程蓝图', 'blueprint', 1], ['烛光书房', 'study', 1], ['像素小镇', 'pixel', 1]]) {
      await p.getByRole('radio', { name, exact: true }).click();
      const got = await until(() => p.evaluate(([i, d]) => document.documentElement.dataset.theme === i && document.documentElement.dataset.scheme === (d ? 'dark' : 'light'), [id, dark]));
      check(`${name}: shows, and is ${dark ? 'dark' : 'light'}`, got && (await p.locator('[data-row=paper]').getByRole('radio').count() > 0) === !!dark);
    }
    await p.locator('#set-follow').click();
    check('跟随系统 is a switch of its own', await until(async () => (await settings()).ui.theme === 'system') && (await p.locator('.theme-card[aria-checked=true]').count()) === 0);
    await p.locator('#set-follow').click();
    check('…and leaves the theme one sees', await until(async () => (await settings()).ui.theme === 'light'));
    await p.getByRole('radio', { name: '电子墨水' }).click();
    await p.locator('.set-head').getByRole('button', { name: '关闭' }).click(); // at once, before the moment is over
    check('closing right after a change loses nothing', await until(async () => (await settings()).ui.theme === 'eink'));
    await gear(p); await page(p, '阅读助手');
    await p.locator('#set-assistant-model').fill('typed-and-closed'); await p.locator('#set-assistant-model').press('Escape');
    check('Esc in a field takes the typing back', (await p.locator('#set-assistant-model').inputValue()) === (before.assistant.model ?? '') && (await p.locator('.set-window').count()) === 1);
    await p.locator('#set-assistant-model').fill('typed-and-closed'); await p.locator('.set-backdrop').click({ position: { x: 5, y: 5 } });
    check('a name typed is kept when the window is closed', await until(async () => (await settings()).assistant.model === 'typed-and-closed'), (await settings()).assistant.model);
    await put('/api/settings', { assistant: { model: before.assistant.model } });

    // ------------------------------------------------ every service has its own key
    await p.reload(); await p.waitForTimeout(1500); await gear(p); await page(p, '翻译');
    const mine = before.api;
    const sent = []; p.on('request', (r) => { if (/api\/settings/.test(r.url()) && r.method() !== 'GET') sent.push(r.postData() ?? ''); });
    await p.locator('#set-api-provider').selectOption('openai');
    check('another service: its address and model', await until(async () => { const a = (await settings()).api; return a.provider === 'openai' && a.base_url === 'https://api.openai.com/v1' && a.model === 'gpt-4o-mini'; }), (await settings()).api);
    check('…and no key', (await settings()).api.api_key_masked === null && await until(async () => (await p.locator('#set-api-key').getAttribute('type')) === 'password'));
    check('it says what is missing', /还没有填 Key/.test(await p.locator('.set-test').innerText()));
    check('思考模式 only where it exists', (await p.locator('[data-row=thinking]').count()) === 0);
    await p.locator('#set-api-key').fill('sk-e2e-openai-7777'); await p.locator('#set-api-key').press('Enter');
    check('the key is taken over with Enter', await until(async () => /7777/.test(await p.locator('.set-key').innerText().catch(() => ''))));
    check('the field does not keep it', !(await p.content()).includes('sk-e2e-openai-7777'));
    await p.locator('#set-api-provider').selectOption(mine.provider);
    check('back: its own key, address and model', await until(async () => { const a = (await settings()).api; return a.provider === mine.provider && a.api_key_masked === mine.api_key_masked && a.base_url === mine.base_url && a.model === mine.model; }), (await settings()).api);
    check('the list marks those with a key', await until(async () => /OpenAI（已存 Key）/.test(await p.locator('#set-api-provider').innerText())));
    check('a change sends only what changed', sent.every((x) => !/pricing|"ui"/.test(x)), sent);
    await p.getByRole('button', { name: '测试连接' }).click();
    check('测试连接 answers', await until(async () => /连上了/.test(await p.locator('.set-result').first().innerText().catch(() => '')), 9000), await p.locator('.set-test').innerText());
    await p.getByRole('button', { name: '看看有哪些' }).click(); await p.waitForTimeout(900);
    check('the models of the service, or why not', (await p.locator('.set-models').count()) + (await p.locator('.set-result.is-bad').count()) > 0);
    await shot(p, 'service');
    await p.locator('#set-api-provider').selectOption('openai'); await p.locator('.set-key').waitFor();
    await p.getByRole('button', { name: '移除' }).click(); await p.getByRole('button', { name: '确认移除' }).click();
    check('a key is removed after asking once more', await until(async () => !(await settings()).api.keys.openai));
    await p.locator('#set-api-provider').selectOption(mine.provider); await until(async () => (await settings()).api.provider === mine.provider);

    // ------------------------------------------------ looking for a setting
    const labels = await p.locator('.settings-nav-btn span').allInnerTexts(); let dead = [];
    for (const label of labels) {
      await p.locator('.set-find input').fill(label); await p.waitForTimeout(80);
      const n = await p.locator('.set-found button').count();
      for (let i = 0; i < n; i++) {
        await p.locator('.set-find input').fill(label);
        const name = await p.locator('.set-found button span').nth(i).innerText(); await p.locator('.set-found button').nth(i).click();
        const there = await until(() => p.evaluate(() => { const r = [...document.querySelectorAll('.set-body [data-row]')]; return r.length > 0 && (!!document.querySelector('.is-wanted') || r.some((x) => ['theme', 'usage', 'update'].includes(x.dataset.row))); }), 1500);
        if (!there) dead.push(name);
      }
      if (!n) dead.push(`${label}: nothing`);
    }
    check('every setting that is found is there', dead.length === 0, dead);
    await p.locator('.set-find input').fill('皮肤'); check('other words find it as well', /主题/.test(await p.locator('.set-found').innerText()));
    await p.locator('.set-find input').press('Escape'); check('Esc first empties the search', (await p.locator('.set-window').count()) === 1 && (await p.locator('.set-find input').inputValue()) === '');

    // ------------------------------------------------ keys
    await page(p, '快捷键');
    await p.locator('#set-key-toggleMode').click(); await p.keyboard.press('v');
    check('the same key twice is said', /和「.*」用了同一个键/.test(await p.locator('[data-row=key-toggleMode]').innerText()));
    await p.locator('#set-key-toggleMode').click(); await p.keyboard.press('Backspace');
    check('a key can be switched off', (await p.locator('#set-key-toggleMode').innerText()) === '没有');
    await p.getByRole('button', { name: '全部恢复默认' }).click();
    check('all back to normal', (await p.locator('#set-key-toggleMode').innerText()) === 'M' && await until(async () => Object.keys((await settings()).ui.shortcuts ?? {}).length === 0));
    check('keys are written as on the keyboard', (await p.locator('#set-key-prevPage').innerText()) === '←');

    // ------------------------------------------------ the pet does as it is told
    await page(p, '小页');
    await p.locator('#set-presence').getByRole('radio', { name: '安静' }).click();
    check('小页在哪 reaches the pet', (await p.evaluate(() => localStorage.getItem('pdftr.pet.presence'))) === 'quiet');
    check('主动提示 rests meanwhile', await p.locator('#set-tips').isDisabled());
    await p.locator('#set-presence').getByRole('radio', { name: '自由' }).click(); await p.locator('#set-tips').click();
    check('别再提示 has a way back', (await p.evaluate(() => localStorage.getItem('pdftr.pet.tips'))) === 'on'); await p.locator('#set-tips').click();
    await p.locator('#set-dress').click(); await p.waitForTimeout(900);
    check('换装 opens the wardrobe', (await p.locator('.set-window').count()) === 0 && (await p.locator('input[type=range]').count()) > 0);
    await p.keyboard.press('Escape'); await p.keyboard.press('Escape');

    // ------------------------------------------------ nothing happens behind a window, or on the home page
    const calls = []; p.on('request', (r) => { if (/\/api\/translate/.test(r.url())) calls.push(r.url()); });
    await p.reload(); await p.waitForTimeout(1800); await gear(p); await p.locator('.set-window').waitFor();
    const was = await p.locator('.page-input').inputValue();
    await p.keyboard.press('t'); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(400);
    const is = await p.locator('.page-input').inputValue();
    check('keys do not reach the page behind', calls.length === 0 && is === was, { calls, was, is });
    await p.keyboard.press('Escape'); await p.waitForTimeout(200); check('Esc closes the settings', (await p.locator('.set-window').count()) === 0);
    await p.locator('.home-tab').click(); await p.waitForTimeout(700); await p.keyboard.press('t'); await p.keyboard.press('m'); await p.waitForTimeout(300);
    check('the home page has no reading keys', calls.length === 0 && (await p.evaluate(() => localStorage.getItem('pdftr.mode'))) !== 'flow');
    check('the toolbar is not there either', !(await p.locator('.toolbar').isVisible()));
    await p.keyboard.press('Control+f'); check('Ctrl+F looks on the shelf', await p.evaluate(() => !!document.activeElement?.closest('.home-search')));
    await p.evaluate(() => document.activeElement?.blur());
    await p.keyboard.press('Shift+D'); check('Shift+D: dark', await until(() => p.evaluate(() => document.documentElement.dataset.scheme === 'dark')));
    await p.keyboard.press('Shift+D'); check('…and back to the theme one had', await until(() => p.evaluate(() => document.documentElement.dataset.theme === 'eink')));
    await until(async () => (await settings()).ui.theme === 'eink');

    // ------------------------------------------------ documents: name, delete, undo
    const tag = `E2E ${Date.now() % 100000}`;
    const id = String((await json('/api/documents/blank', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: tag }) })).doc_id);
    const has = async () => (await json('/api/documents')).some((d) => String(d.id) === id);
    await p.reload(); await p.waitForTimeout(1800);
    await p.locator('.new-tab > button').click(); await p.locator('.add-find input').fill(tag); await p.waitForTimeout(150); await shot(p, 'add');
    await p.locator('.add-find input').press('Enter'); await p.waitForTimeout(900);
    check('＋ opens a document from the library', /E2E/.test(await p.locator('.doc-tab.active').innerText()));
    await p.locator('.doc-tab.active').click({ button: 'right' }); await p.getByRole('menuitem', { name: /改名/ }).click();
    await p.locator('.modal input').first().fill(`${tag} renamed`); await p.locator('.modal').getByRole('button', { name: '保存' }).click();
    check('renamed in the tab and on the server', await until(async () => /renamed/.test(await p.locator('.doc-tab.active').innerText()) && (await json(`/api/documents/${id}`)).title === `${tag} renamed`));
    await p.locator('.home-tab').click(); await p.waitForTimeout(700);
    const card = p.locator('.home-card', { hasText: `${tag} renamed` });
    await card.click({ button: 'right' }); await p.getByRole('menuitem', { name: '删除文档' }).click(); await p.waitForTimeout(400);
    check('deleted: off the shelf and out of the tabs', (await card.count()) === 0 && (await p.locator('.doc-tab', { hasText: tag }).count()) === 0);
    await shot(p, 'undo');
    await p.getByRole('button', { name: '撤销' }).click(); await p.waitForTimeout(600);
    check('撤销 brings it back, its tab too', (await card.count()) === 1 && (await p.locator('.doc-tab', { hasText: tag }).count()) === 1 && (await has()));
    await card.click({ button: 'right' }); await p.getByRole('menuitem', { name: '删除文档' }).click();
    check('it is really gone once the message is', await until(async () => !(await has()), 11000));

    // ------------------------------------------------ backups
    await gear(p); await page(p, '数据与备份'); await p.locator('.set-backups li').first().waitFor();
    const top = await p.locator('.set-backups li').first().innerText(); await p.waitForTimeout(1100);
    await p.getByRole('button', { name: '立即备份' }).click();
    check('a backup is made and listed', await until(async () => (await p.locator('.set-backups li').first().innerText()) !== top));
    const n = (await json('/api/documents')).length;
    await p.waitForTimeout(1100); await p.locator('.set-backups button').first().click(); await p.locator('.set-backups button', { hasText: '确认恢复' }).click();
    check('going back to it', await until(async () => /已恢复/.test(await p.locator('.toasts').innerText().catch(() => '')), 15000) && (await json('/api/documents')).length === n);
    check('the settings are as they were', (await settings()).api.api_key_masked === mine.api_key_masked);

    // ------------------------------------------------ how it starts
    await gear(p); await page(p, '阅读'); await p.getByRole('radio', { name: '显示首页' }).click(); await p.keyboard.press('Escape');
    await p.reload(); await p.waitForTimeout(1800); check('打开软件时 显示首页', await p.locator('.home-now').isVisible());
    await p.locator('.doc-tab').first().click(); await p.waitForTimeout(700); await p.getByRole('button', { name: '逐句对照' }).click();
    await p.evaluate(() => localStorage.setItem('pdftr.start', 'last')); await p.reload(); await p.waitForTimeout(2000);
    check('the view is remembered', (await p.getByRole('button', { name: '逐句对照' }).getAttribute('aria-pressed')) === 'true' && !(await p.locator('.home-now').isVisible()));
    await p.context().close();

    // ------------------------------------------------ nothing set up yet; a new version
    p = await open('/', { 'pdftr.update.checked': '0' }, (ctx) => ctx.route('**/api/settings', async (r) => { const j = await (await r.fetch()).json(); j.api = { ...j.api, configured: false, api_key_masked: null }; j.assistant = { ...j.assistant, configured: false }; await r.fulfill({ json: j }); }));
    const started = []; p.on('request', (r) => { if (/\/api\/translate/.test(r.url())) started.push(r.url()); });
    await p.getByRole('button', { name: /翻译全文/ }).click();
    check('翻译全文 without a key says what is missing', await until(async () => /翻译服务还没有设置/.test(await p.locator('.toasts').innerText())) && started.length === 0, started);
    await p.locator('.toast-action', { hasText: '去设置' }).click(); await p.locator('#set-api-provider').waitFor();
    check('…and leads there', (await p.locator('.settings-nav-btn.active').innerText()).includes('翻译'));
    check('nine pages without the pet', (await p.locator('.settings-nav-btn').count()) === 9); await p.keyboard.press('Escape');
    check('a new version: a message with a button', await until(async () => (await p.locator('.toast-action', { hasText: '去更新' }).count()) === 1, 12000));
    await p.locator('.toast-action', { hasText: '去更新' }).click(); check('…to the page about it', /9\.9\.9/.test(await p.locator('.set-body').innerText()) || await until(async () => /9\.9\.9/.test(await p.locator('.set-body').innerText())));
    await p.context().close();

    // ------------------------------------------------ the server is away
    p = await open('/pet', {}, (ctx) => ctx.route('**/api/settings', (r) => (r.request().method() === 'PUT' && globalThis.away ? r.abort() : r.continue())));
    globalThis.away = true; await gear(p); await page(p, '外观'); await p.getByRole('radio', { name: '有机自然' }).click();
    check('not saved: it says so', await until(async () => /没有保存成功/.test(await p.locator('.set-state').innerText())));
    globalThis.away = false; await p.locator('.set-state .link-btn').click();
    check('再试一次 saves it', await until(async () => (await settings()).ui.theme === 'organic'));
    await p.context().close();
  } catch (e) { bad++; console.log('BAD stopped:', e.message.split('\n')[0]); console.log(e.stack.split('\n').filter((l) => /settings\.js/.test(l))[0]); }
  await put('/api/settings', { ui: before.ui, assistant: { model: before.assistant.model } });
  check('no page errors', errs.length === 0, errs);
  await b.close(); console.log(bad ? `${bad} failed` : 'all good'); process.exit(bad ? 1 : 0);
})();
