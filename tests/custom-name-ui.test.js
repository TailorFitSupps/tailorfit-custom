// Custom bag-name UI in a real browser (headless Chrome): defaults, Mix pre-select, preview, 15-grapheme cap,
// in-memory prefill, payload shape sent to the signer, no unsigned navigation, flag-gated Terms v3 pop-up.
// Run from the repo root after npm install:  node tests/custom-name-ui.test.js

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'custom-supplement.js'), 'utf8');

const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"></head>
<body>
  <div class="ingredient-list" hidden>
    <div class="ingredient-item" data-name="Creatine Monohydrate" data-description="x" data-category="Creatine" data-supplement-type="daily" data-min="1" data-max="10" data-steps="10" data-suggested-dosage="5" data-price="0.02" data-cost-per-gram="0.02" data-calories="0"></div>
    <div class="ingredient-item" data-name="Caffeine" data-description="x" data-category="Energy &amp; Focus" data-supplement-type="pre" data-min="0.05" data-max="0.4" data-steps="8" data-suggested-dosage="0.2" data-price="0.02" data-cost-per-gram="0.02" data-calories="0"></div>
    <div class="ingredient-item" data-name="Citrulline" data-description="x" data-category="Amino Acids" data-supplement-type="pre" data-min="1" data-max="8" data-steps="8" data-suggested-dosage="6" data-price="0.02" data-cost-per-gram="0.02" data-calories="0"></div>
  </div>
  <div id="flavor-data-list"><div class="w-dyn-item"><span class="flavor-name">Mango</span><span class="flavor-price">0.5</span><span class="flavor-weight">1</span><span class="flavor-calories">0</span></div></div>
  <div id="tf-builder">
    <input id="search" type="search"><div id="chips"></div><div id="catalog"></div><div id="flavors"></div><ul id="blendList"></ul>
    <div class="summary"><span id="subtotal"></span><button id="addCart" type="button">Add to Cart</button></div>
  </div>
  <script src="/custom-supplement.js" defer></script>
</body></html>`;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};

async function main() {
  const { chromium } = require('playwright');
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    if (url === '/custom-supplement.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      res.end(src);
    } else if (url === '/signed-ok') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><body>signed</body></html>');
    } else {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

  async function openPage({ customer, flag, signStatus = 200 } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    const state = { signBodies: [], customerCalls: 0, errors: [], consoleText: [] };
    page.on('pageerror', (e) => state.errors.push(e));
    page.on('console', (m) => state.consoleText.push(m.text()));
    if (flag) await page.addInitScript(() => { window.TF_NAME_DISCLAIMER = true; });
    await page.route('https://userpresets.netlify.app/**', (route) => route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: '{}' }));
    await page.route('https://tailorfit.foxycart.com/**', (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-origin': base, 'access-control-allow-credentials': 'true' } });
      state.customerCalls += 1;
      const h = { ...CORS, 'access-control-allow-origin': base, 'access-control-allow-credentials': 'true', 'content-type': 'application/json' };
      if (customer === undefined) return route.fulfill({ status: 401, headers: h, body: '{}' });
      if (customer === 'fail') return route.abort();
      return route.fulfill({ status: 200, headers: h, body: JSON.stringify(customer) });
    });
    await page.route('https://userpresets.netlify.app/.netlify/functions/foxy-sign-cart', (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      state.signBodies.push(JSON.parse(route.request().postData()));
      if (signStatus !== 200) return route.fulfill({ status: signStatus, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"success":false}' });
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ success: true, url: `${base}/signed-ok` }) });
    });
    await page.goto(`${base}/`, { waitUntil: 'load' });
    await page.evaluate(() => {
      ['Creatine Monohydrate', 'Caffeine', 'Citrulline'].forEach((n, i) => addToBlend(n, [5, 0.2, 6][i]));
      flavor = 'Mango'; renderFlavors(); renderSummary();
    });
    return { ctx, page, state };
  }

  try {
    // 1. Defaults: unchecked, hidden body, Mix pre-selected, field attributes, 44px / 16px.
    {
      const { ctx, page, state } = await openPage();
      assert.deepStrictEqual(state.errors, [], 'init threw');
      assert.strictEqual(await page.isChecked('#tfnBox'), false, 'box starts unchecked');
      assert.strictEqual(await page.isVisible('#tfnBody'), false, 'name controls hidden until checked');
      assert.strictEqual(await page.$eval('#tfBagName', (el) => el.previousElementSibling && el.previousElementSibling.id), 'flavors', 'name controls sit directly below the flavor picker');
      assert.strictEqual(await page.evaluate(() => {
        const pick = document.querySelector('.tfn-pick');
        const flavors = document.getElementById('flavors');
        const name = document.getElementById('tfBagName');
        return !!(pick && flavors && name
          && (pick.compareDocumentPosition(flavors) & Node.DOCUMENT_POSITION_FOLLOWING)
          && (flavors.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING)
          && !name.contains(pick));
      }), true, 'Pre/Post/Mix stay above the flavor picker and outside the name section');
      assert.strictEqual(await page.isVisible('.tfn-pick'), false, 'Pre/Post/Mix stay hidden until the name box is checked');
      assert.strictEqual(await page.$eval('#tfnLabel', (el) => el.textContent), 'Your first name');
      assert.strictEqual(await page.$eval('#tfnBoxText', (el) => el.textContent), 'Put my name on my bag');
      assert.strictEqual(await page.$eval('input[name=tfnSuffix]:checked', (el) => el.value), 'Mix', 'Mix is pre-selected');
      assert.deepStrictEqual(await page.$$eval('input[name=tfnSuffix]', (els) => els.map((e) => e.value)), ['Pre', 'Post', 'Mix']);
      const y0 = await page.evaluate(() => { const y = window.scrollY; document.getElementById('tfnBox').click(); return y; });
      await page.waitForSelector('#tfnField', { state: 'visible' });
      const attrs = await page.$eval('#tfnField', (el) => ({
        type: el.getAttribute('type'), ac: el.getAttribute('autocomplete'), ek: el.getAttribute('enterkeyhint'),
        im: el.getAttribute('inputmode'), ml: el.hasAttribute('maxlength'), fs: parseFloat(getComputedStyle(el).fontSize),
        h: el.getBoundingClientRect().height,
      }));
      assert.deepStrictEqual([attrs.type, attrs.ac, attrs.ek, attrs.im, attrs.ml], ['text', 'given-name', 'done', 'text', false]);
      assert.ok(attrs.fs >= 16, 'field font >= 16px');
      assert.ok(attrs.h >= 44, 'field >= 44px tall');
      for (const sel of ['.tfn-check', '.tfn-opt']) {
        const boxes = await page.$$eval(sel, (els) => els.map((e) => e.getBoundingClientRect().height));
        boxes.forEach((h) => assert.ok(h >= 44, `${sel} >= 44px (${h})`));
      }
      assert.strictEqual(await page.evaluate(() => window.scrollY), y0, 'checking the box does not scroll the page');
      assert.strictEqual(await page.isVisible('#tfnNote').catch(() => false), false, 'Terms v3 pop-up OFF by default');
      assert.strictEqual(await page.$('#tfnNote'), null);
      assert.strictEqual(await page.$('#tfnTip'), null, 'no info icon while the disclaimer flag is OFF');
      assert.strictEqual(await page.$eval('#tfnHelp', (el) => el.hidden), true, 'no helper in guest mode');
      assert.strictEqual(await page.$eval('#tfnChars', (el) => el.hidden), true, 'characters-removed line hidden until the field strips something');
      assert.strictEqual(await page.$eval('#tfnPickLegend', (el) => el.textContent), 'Pick Pre, Post, or Mix');
      assert.strictEqual(await page.$eval('#tfnCount', (el) => el.textContent), '0/15');
      assert.strictEqual(await page.$eval('#tfnPreview', (el) => el.textContent), '', 'no preview without a name');
      await ctx.close();
    }

    // 2. Unchecked: Add to Cart unchanged (no name fields).
    {
      const { ctx, page, state } = await openPage();
      await page.click('#addCart');
      await page.waitForURL('**/signed-ok');
      assert.strictEqual(state.signBodies.length, 1);
      const b = state.signBodies[0].build;
      assert.deepStrictEqual(Object.keys(b).sort(), ['displayPrice', 'flavor', 'ingredients']);
      await ctx.close();
    }

    // 3. Checked + empty name: blocked with empty-name string, nothing sent.
    {
      const { ctx, page, state } = await openPage();
      await page.click('#tfnBox');
      await page.click('#addCart');
      assert.strictEqual(await page.$eval('#tfnErr', (el) => el.textContent), 'Add a first name, or untick to skip.');
      assert.strictEqual(state.signBodies.length, 0, 'nothing sent');
      await page.fill('#tfnField', 'Sam');
      assert.strictEqual(await page.isVisible('#tfnErr'), false, 'error clears on typing');
      await ctx.close();
    }

    // 4. Preview + possessive + payload (Mix default, then switch).
    {
      const { ctx, page, state } = await openPage();
      await page.click('#tfnBox');
      await page.fill('#tfnField', 'James');
      assert.strictEqual(await page.$eval('#tfnPreview', (el) => el.textContent), 'Your bag will say "James\' Mix"');
      assert.strictEqual(await page.$eval('#tfnBoxText', (el) => el.textContent), 'Put my name on my bag (it\'ll say "James\' Mix")');
      await page.click('.tfn-opt:has(input[value=Pre])');
      assert.strictEqual(await page.$eval('#tfnPreview', (el) => el.textContent), 'Your bag will say "James\' Pre"');
      await page.fill('#tfnField', "Dave's");
      assert.strictEqual(await page.$eval('#tfnPreview', (el) => el.textContent), 'Your bag will say "Dave\'s Pre"', 'typed possessive does not double');
      await page.click('.tfn-opt:has(input[value=Post])');
      await page.click('#addCart');
      await page.waitForURL('**/signed-ok');
      const b = state.signBodies[0].build;
      assert.strictEqual(b.customName, 'Dave');
      assert.strictEqual(b.nameOnBag, true);
      assert.strictEqual(b.suffix, 'Post');
      assert.deepStrictEqual(Object.keys(b).sort(), ['customName', 'displayPrice', 'flavor', 'ingredients', 'nameOnBag', 'suffix']);
      assert.ok(!JSON.stringify(state.signBodies[0]).includes("Dave's"), 'composed name never sent');
      assert.ok(!Object.keys(state.signBodies[0]).some((k) => ['name', 'code', 'price', 'params'].includes(k)));
      assert.ok(state.consoleText.every((t) => !/Dave|James/.test(t)), 'names never logged');
      await ctx.close();
    }

    // 4b. Default Mix is what gets sent when the customer never touches the picker.
    {
      const { ctx, page, state } = await openPage();
      await page.click('#tfnBox');
      await page.fill('#tfnField', 'Chris');
      await page.click('#addCart');
      await page.waitForURL('**/signed-ok');
      assert.strictEqual(state.signBodies[0].build.suffix, 'Mix');
      assert.strictEqual(await page.evaluate(() => 0), 0);
      await ctx.close();
    }

    // 5. 15-grapheme cap: field never shows more; counter and at-limit string; decomposed é counts once.
    {
      const { ctx, page } = await openPage();
      await page.click('#tfnBox');
      await page.fill('#tfnField', 'Abcdefghijklmnopqrst');
      assert.strictEqual(await page.inputValue('#tfnField'), 'Abcdefghijklmno');
      assert.strictEqual(await page.$eval('#tfnCount', (el) => el.textContent), '15/15');
      assert.strictEqual(await page.$eval('#tfnLimit', (el) => el.textContent), '15 characters max.');
      assert.strictEqual(await page.$eval('#tfnCount', (el) => el.closest('[aria-live]').getAttribute('aria-live')), 'polite');
      await page.fill('#tfnField', 'e\u0301'.repeat(16));
      assert.strictEqual(await page.$eval('#tfnCount', (el) => el.textContent), '15/15');
      assert.strictEqual(await page.evaluate(() => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(document.getElementById('tfnField').value)].length), 15);
      await page.fill('#tfnField', 'Zo\u00eb\u2019s <b>\u{1F4AA}');
      assert.strictEqual(await page.inputValue('#tfnField'), "Zo\u00eb's b");
      await ctx.close();
    }

    // 6. Prefill: in-memory only; fine when first_name is absent or the call fails; never overwrites typing.
    {
      const { ctx, page, state } = await openPage({ customer: { id: 7, first_name: 'Dave', last_name: 'Zed', email: 'dave.zed@example.com' } });
      await page.click('#tfnBox');
      await page.waitForFunction(() => document.getElementById('tfnField').value === 'Dave');
      assert.strictEqual(await page.$eval('#tfnPreview', (el) => el.textContent), 'Your bag will say "Dave\'s Mix"');
      assert.strictEqual(await page.isVisible('#tfnGift'), true, 'gift toggle offered after prefill');
      const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + '|' + document.cookie + '|' + JSON.stringify({ ...sessionStorage }));
      assert.ok(!/Dave/.test(stored), 'first name not written to storage or cookies');
      await page.click('#tfnGift');
      assert.strictEqual(await page.inputValue('#tfnField'), '');
      assert.strictEqual(await page.$eval('#tfnLabel', (el) => el.textContent), 'First name');
      assert.strictEqual(await page.getAttribute('#tfnField', 'placeholder'), 'Sam');
      assert.strictEqual(await page.$eval('#tfnHelp', (el) => el.textContent), 'For a gift? Enter their first name.');
      assert.strictEqual(await page.isVisible('#tfnGift'), false);
      assert.strictEqual(state.errors.length, 0);
      await ctx.close();
    }
    for (const customer of [{ id: 7, email: 'x@example.com' }, undefined, 'fail', { id: 7, first_name: '  ' }]) {
      const { ctx, page, state } = await openPage({ customer });
      await page.click('#tfnBox');
      await page.waitForTimeout(300);
      assert.strictEqual(await page.inputValue('#tfnField'), '', 'no first_name -> empty field');
      await page.click('#tfnBox'); // untick: Add to Cart is unaffected by a failed prefill
      await page.click('#addCart');
      await page.waitForURL('**/signed-ok');
      assert.strictEqual(state.signBodies[0].build.nameOnBag, undefined);
      await ctx.close();
    }
    {
      // Typing before the prefill resolves wins over the prefill.
      const { ctx, page } = await openPage({ customer: { id: 7, first_name: 'Dave' } });
      await page.click('#tfnBox');
      await page.fill('#tfnField', 'Mo');
      await page.waitForTimeout(300);
      assert.strictEqual(await page.inputValue('#tfnField'), 'Mo');
      await ctx.close();
    }

    // 7. Unchecking keeps the typed name; re-check restores it but resets the pick to Mix; fallback sends nothing.
    // Loading a blend (preset / saved / last order) never touches the name or the pick.
    {
      const { ctx, page, state } = await openPage();
      await page.click('#tfnBox');
      await page.fill('#tfnField', 'Sam');
      await page.click('.tfn-opt:has(input[value=Post])');
      await page.click('#tfnBox');
      assert.strictEqual(await page.isVisible('#tfnBody'), false);
      await page.evaluate(() => {
        applyBlend([{ name: 'Caffeine', dosage: 0.2 }, { name: 'Citrulline', dosage: 6 }, { name: 'Creatine Monohydrate', dosage: 5 }], 'Mango');
        loadLastOrderFromItem({ name: 'Dave\'s Pre', options: [{ name: 'Ingredient1', value: 'Caffeine - 200mg' }, { name: 'Flavor', value: 'Mango' }] });
      });
      // Phase 2 F3: replacing a started blend asks first; confirm so the load completes.
      await page.waitForSelector('#tfm-replace.open');
      await page.click('[data-tfm-replace-yes]');
      await page.waitForFunction(() => !document.getElementById('tfm-replace')?.classList.contains('open'));
      await page.click('#tfnBox');
      assert.strictEqual(await page.inputValue('#tfnField'), 'Sam');
      assert.strictEqual(await page.$eval('input[name=tfnSuffix]:checked', (el) => el.value), 'Mix', 're-tick resets the pick to Mix');
      await ctx.close();
    }

    // 8. Signer failure: try-again message, no navigation.
    {
      const { ctx, page, state } = await openPage({ signStatus: 503 });
      await page.click('#tfnBox');
      await page.fill('#tfnField', 'Sam');
      await page.click('#addCart');
      await page.waitForSelector('.tf-sign-error');
      assert.strictEqual(await page.$eval('.tf-sign-error', (el) => el.textContent), 'Something went wrong. Please try again.');
      assert.ok(!page.url().includes('signed-ok'), 'no navigation on signer failure');
      await ctx.close();
    }

    // 10. Re-ticking resets the picker to Mix; characters-removed line (guest and gift); brace strip in the field.
    {
      const { ctx, page } = await openPage();
      await page.click('#tfnBox');
      await page.click('.tfn-opt:has(input[value=Post])');
      assert.strictEqual(await page.$eval('input[name=tfnSuffix]:checked', (el) => el.value), 'Post');
      await page.click('#tfnBox');
      await page.click('#tfnBox');
      assert.strictEqual(await page.$eval('input[name=tfnSuffix]:checked', (el) => el.value), 'Mix', 're-tick resets the pick to Mix');

      const CHARS = "Letters, numbers, spaces, and - ' . only.";
      await page.fill('#tfnField', 'Dave');
      assert.strictEqual(await page.$eval('#tfnChars', (el) => el.hidden), true, 'clean typing shows no line');
      await page.fill('#tfnField', "O'Brien-Smith.");
      assert.strictEqual(await page.$eval('#tfnChars', (el) => el.hidden), true, 'allowed punctuation shows no line');
      await page.fill('#tfnField', 'Dave$');
      assert.strictEqual(await page.inputValue('#tfnField'), 'Dave');
      assert.strictEqual(await page.$eval('#tfnChars', (el) => el.textContent), CHARS);
      assert.strictEqual(await page.isVisible('#tfnChars'), true);
      await page.fill('#tfnField', '');
      assert.strictEqual(await page.$eval('#tfnChars', (el) => el.hidden), true, 'cleared field clears the line');
      await page.fill('#tfnField', 'Dave{p-10}');
      assert.strictEqual(await page.inputValue('#tfnField'), 'Dave', 'brace group stripped with its contents');
      assert.strictEqual(await page.isVisible('#tfnChars'), true, 'brace strip shows the line');
      assert.strictEqual(await page.$eval('#tfnPreview', (el) => el.textContent), 'Your bag will say "Dave\'s Mix"');
      await page.click('#tfnBox');
      await page.click('#tfnBox');
      assert.strictEqual(await page.$eval('#tfnChars', (el) => el.hidden), true, 'untick clears the line');
      await ctx.close();
    }
    {
      const { ctx, page } = await openPage({ customer: { id: 7, first_name: 'Dave' } });
      await page.click('#tfnBox');
      await page.waitForFunction(() => document.getElementById('tfnField').value === 'Dave');
      await page.click('#tfnGift');
      assert.strictEqual(await page.$eval('#tfnHelp', (el) => el.textContent), 'For a gift? Enter their first name.');
      await page.fill('#tfnField', 'Sam\ud83d\udcaa');
      assert.strictEqual(await page.inputValue('#tfnField'), 'Sam');
      assert.strictEqual(await page.isVisible('#tfnHelp'), true, 'gift helper stays');
      assert.strictEqual(await page.isVisible('#tfnChars'), true, 'gift helper does not hide the characters-removed line');
      assert.strictEqual(await page.$eval('#tfnChars', (el) => el.textContent), "Letters, numbers, spaces, and - ' . only.");
      await ctx.close();
    }

    // 9. Terms v3 note: only behind the flag; opens from the info icon next to the checkbox; body verbatim; link.
    {
      const { ctx, page } = await openPage({ flag: true });
      assert.strictEqual(await page.isVisible('#tfnNote'), false, 'not an always-visible note');
      assert.strictEqual(await page.isVisible('#tfnBody'), false, 'box still unchecked');
      assert.strictEqual(await page.evaluate(() => {
        const name = document.getElementById('tfBagName');
        const flavors = document.getElementById('flavors');
        const note = document.getElementById('tfnNote');
        const tip = document.getElementById('tfnTip');
        return !!(name && flavors && note && tip && name.contains(note) && name.contains(tip)
          && (flavors.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING));
      }), true, 'disclaimer stays with the name section below the flavor picker');
      const tip = await page.$eval('#tfnTip', (el) => ({
        aria: el.getAttribute('aria-label'), expanded: el.getAttribute('aria-expanded'), text: el.textContent,
        w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height, sameRow: el.parentElement.id === 'tfnRow' && !!el.parentElement.querySelector('#tfnBox'),
        insideLabel: !!el.closest('label'),
      }));
      assert.strictEqual(tip.text, '\u24D8');
      assert.strictEqual(tip.aria, 'About custom names');
      assert.strictEqual(tip.expanded, 'false');
      assert.ok(tip.sameRow && !tip.insideLabel, 'icon sits next to the checkbox, outside its label');
      assert.ok(tip.w >= 44 && tip.h >= 44, `icon tap target >= 44px (${tip.w}x${tip.h})`);
      await page.click('#tfnTip');
      assert.strictEqual(await page.isChecked('#tfnBox'), false, 'tapping the icon does not tick the box');
      assert.strictEqual(await page.isVisible('#tfnNote'), true, 'opens on tap');
      assert.strictEqual(await page.getAttribute('#tfnTip', 'aria-expanded'), 'true');
      const text = await page.$eval('#tfnNote', (el) => el.firstChild.textContent.trim());
      assert.strictEqual(text, 'We reserve the right to review, alter, or reject custom names for whatever reason.');
      assert.strictEqual(await page.$eval('#tfnNote a', (el) => el.getAttribute('href')), '/terms#naming-your-formula');
      assert.strictEqual(await page.$eval('#tfnNote a', (el) => el.textContent), 'Naming terms');
      await page.click('#tfnTip');
      assert.strictEqual(await page.isVisible('#tfnNote'), false, 'closes on second tap');
      await page.click('#tfnTip');
      await page.keyboard.press('Escape');
      assert.strictEqual(await page.isVisible('#tfnNote'), false, 'Escape closes');
      await page.click('#tfnBox');
      assert.strictEqual(await page.isVisible('#tfnNote'), false, 'ticking the box does not open it');
      assert.strictEqual(await page.isVisible('#tfnTip'), true, 'icon stays beside the checked box');
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log('custom-name-ui.test.js: ok');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
