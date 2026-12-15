// Tour stays off until How this works is clicked; Your Blend list is not a short inner scroll;
// name section sits below the flavor picker. Run: node tests/builder-tour-blend.test.js

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'custom-supplement.js'), 'utf8');
const coach = fs.readFileSync(path.join(root, 'webflow/custom-supplement-page-footer-coach.html'), 'utf8');

assert.ok(!/if\s*\(\s*!seen\(\)\s*\)\s*open\s*\(/.test(coach), 'tour does not auto-open');
assert.ok(coach.includes('background:#f6f60b'), 'How this works uses palette yellow #f6f60b');
assert.ok(coach.includes('color:#171a16'), 'How this works text uses #171a16');
assert.ok(/\.tfc-replay\{[^}]*background:#f6f60b/.test(coach), 'replay control is a yellow button');
assert.ok(src.includes("insertBefore(wrap, after.nextSibling)"), 'name section is placed below the flavor picker');
assert.ok(src.includes("insertBefore(pickHost, before)"), 'Pre/Post/Mix stay above the flavor picker');

function lin(c) {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = lin((n >> 16) & 255), g = lin((n >> 8) & 255), b = lin(n & 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const L1 = lum('#f6f60b'), L2 = lum('#171a16');
const contrast = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
assert.ok(contrast >= 4.5, `yellow button contrast ${contrast.toFixed(2)} >= 4.5`);

const items = [
  ['Creatine Monohydrate', 'Creatine', '1', '10', '5'],
  ['Caffeine', 'Energy &amp; Focus', '0.05', '0.4', '0.2'],
  ['Beta Alanine', 'Specialty Ingredients', '1', '5', '3'],
  ['Citrulline', 'Amino Acids', '1', '8', '6'],
  ['Betaine', 'Specialty Ingredients', '1', '5', '2.5'],
  ['Taurine', 'Amino Acids', '0.5', '3', '1'],
  ['Tyrosine', 'Amino Acids', '0.5', '3', '1'],
  ['Theanine', 'Specialty Ingredients', '0.05', '0.4', '0.2'],
  ['Coconut Water Powder', 'Specialty Ingredients', '1', '8', '3'],
  ['Ancient Sea Salt', 'Specialty Ingredients', '0.3', '1.5', '0.5'],
  ['Vitamin C', 'Specialty Ingredients', '0.05', '0.5', '0.1'],
  ['Glycine', 'Amino Acids', '1', '5', '3'],
].map(([name, cat, min, max, dose]) =>
  `<div class="ingredient-item" data-name="${name}" data-description="x" data-category="${cat}" data-supplement-type="pre" data-min="${min}" data-max="${max}" data-steps="8" data-suggested-dosage="${dose}" data-price="0.02" data-cost-per-gram="0.02" data-calories="0"></div>`
).join('\n');

const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  #tf-builder .summary{position:sticky;top:12px;display:flex;flex-direction:column;max-height:calc(100vh - 24px);overflow:hidden}
  #tf-builder .sum-scroll{flex:1 1 auto;overflow-y:auto;padding:16px 18px}
  #tf-builder .sum-foot{padding:12px 18px 16px}
  #tf-builder .blend-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
  #tf-builder .bl-item{display:flex;padding:8px 10px}
</style>
</head>
<body>
  <div class="ingredient-list" hidden>${items}</div>
  <div id="flavor-data-list"><div class="w-dyn-item"><span class="flavor-name">Mango</span><span class="flavor-price">0.5</span><span class="flavor-weight">1</span><span class="flavor-calories">0</span></div></div>
  <div id="tf-builder">
    <div class="tfb-hero"><div class="tfb-wrap"><h1>Build</h1></div></div>
    <input id="search" type="search"><div id="chips"></div>
    <div id="presetRail"></div>
    <div id="catalog"></div>
    <aside class="summary">
      <div class="sum-scroll">
        <ul class="blend-list" id="blendList"></ul>
        <div class="flavor-label">Flavor</div>
        <div class="flavors" id="flavors"></div>
      </div>
      <div class="sum-foot">
        <div class="subtotal"><span id="subtotal"></span></div>
        <button id="addCart" type="button">Add to Cart</button>
      </div>
    </aside>
  </div>
  ${coach}
  <script src="/custom-supplement.js" defer></script>
</body></html>`;

async function main() {
  const { chromium } = require('playwright');
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    if (url === '/custom-supplement.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      res.end(src);
    } else {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => typeof addToBlend === 'function');
    await page.waitForSelector('.tfc-replay');
    await page.waitForTimeout(900);
    assert.strictEqual(await page.$('.tfc-pop'), null, 'tour does not open on load');
    const btn = await page.$eval('.tfc-replay', (el) => {
      const cs = getComputedStyle(el);
      return { text: el.textContent, bg: cs.backgroundColor, color: cs.color, h: el.getBoundingClientRect().height, deco: cs.textDecorationLine };
    });
    assert.strictEqual(btn.text, 'How this works');
    assert.strictEqual(btn.bg, 'rgb(246, 246, 11)');
    assert.strictEqual(btn.color, 'rgb(23, 26, 22)');
    assert.ok(btn.h >= 44, 'How this works is at least 44px tall');
    await page.click('.tfc-replay');
    await page.waitForSelector('.tfc-pop');
    assert.ok(await page.$('.tfc-pop'), 'click starts the tour');

    await page.evaluate(() => {
      const names = ['Creatine Monohydrate','Caffeine','Beta Alanine','Citrulline','Betaine','Taurine','Tyrosine','Theanine','Coconut Water Powder','Ancient Sea Salt','Vitamin C','Glycine'];
      names.forEach((n) => addToBlend(n, 1));
    });
    const layout = await page.evaluate(() => {
      const list = document.getElementById('blendList');
      const scroll = document.querySelector('.sum-scroll');
      const name = document.getElementById('tfBagName');
      const flavors = document.getElementById('flavors');
      const foot = document.querySelector('.sum-foot');
      const opts = [...document.querySelectorAll('.tfn-opt')].map((el) => el.getBoundingClientRect().height);
      return {
        rows: list.querySelectorAll('.bl-item').length,
        listOverflow: getComputedStyle(list).overflowY,
        scrollOverflow: getComputedStyle(scroll).overflowY,
        scrollMax: getComputedStyle(scroll).maxHeight,
        nested: scroll.scrollHeight > scroll.clientHeight + 2 && getComputedStyle(scroll).overflowY === 'auto',
        nameAfterFlavors: !!(name && flavors && (flavors.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING)),
        pickBeforeFlavors: !!(flavors && document.querySelector('.tfn-pick') && (document.querySelector('.tfn-pick').compareDocumentPosition(flavors) & Node.DOCUMENT_POSITION_FOLLOWING) && !name.contains(document.querySelector('.tfn-pick'))),
        nameHasCheckbox: !!(name && name.contains(document.getElementById('tfnBox')) && name.contains(document.getElementById('tfnField')) && name.contains(document.getElementById('tfnCount'))),
        nameBeforeFoot: !!(name && foot && (name.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING)),
        footPos: getComputedStyle(foot).position,
        checkbox: document.getElementById('tfnBoxText').textContent,
        count: document.getElementById('tfnCount').textContent,
        optMin: opts.length ? Math.min(...opts) : 0,
      };
    });
    assert.strictEqual(layout.rows, 12, 'twelve ingredient rows');
    assert.ok(layout.scrollOverflow === 'visible' || layout.scrollOverflow === 'clip', `sum-scroll overflow ${layout.scrollOverflow}`);
    assert.strictEqual(layout.nested, false, 'ingredient list is not a nested short scroll');
    assert.strictEqual(layout.nameAfterFlavors, true, 'name section is below the flavor picker');
    assert.strictEqual(layout.pickBeforeFlavors, true, 'Pre/Post/Mix stay above the flavor picker');
    assert.strictEqual(layout.nameHasCheckbox, true, 'name section keeps checkbox, field, and counter');
    assert.strictEqual(layout.nameBeforeFoot, true, 'name section stays above the subtotal');
    assert.strictEqual(layout.checkbox, 'Put my name on my bag');
    assert.strictEqual(layout.count, '0/15');
    assert.notStrictEqual(layout.footPos, 'fixed', 'subtotal is not a fixed overlay');
    assert.notStrictEqual(layout.footPos, 'sticky', 'subtotal is not sticky');
    await page.click('#tfnBox');
    await page.waitForSelector('#tfnField', { state: 'visible' });
    const optH = await page.$$eval('.tfn-opt', (els) => els.map((e) => e.getBoundingClientRect().height));
    optH.forEach((h) => assert.ok(h >= 44, `Pre/Post/Mix height ${h} >= 44`));
    assert.deepStrictEqual(errors, [], 'page errors');
    console.log('builder-tour-blend.test.js: ok');
    console.log(`contrast ${contrast.toFixed(2)}:1; rows ${layout.rows}; scroll ${layout.scrollOverflow}`);
    await ctx.close();
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
