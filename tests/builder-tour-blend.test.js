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
assert.ok(src.includes("min-width: 992px"), 'sticky bar is gated to desktop widths');
assert.ok(src.includes('addToCart()'), 'sticky bar uses the existing Add to Cart handler');
assert.ok(src.includes('tf-sticky-clear'), 'desktop summary reserves space above the sticky bar');
assert.ok(src.includes('stickyBarCoversControls'), 'sticky bar hides if it would cover a control');
assert.ok(src.includes("querySelectorAll('a, button, input, select, textarea"), 'cover check scans the whole page');
assert.ok(src.includes('stickyBuilderCoversBar'), 'bar stays only while the builder layout reaches it');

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
  #tf-builder .layout{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:24px;align-items:start}
  #tf-builder .catalog{min-height:2200px}
  #tf-builder .summary{position:sticky;top:12px;display:flex;flex-direction:column;max-height:calc(100vh - 24px);overflow:hidden}
  #tf-builder .sum-scroll{flex:1 1 auto;overflow-y:auto;padding:16px 18px}
  #tf-builder .sum-foot{padding:12px 18px 16px}
  #tf-builder .blend-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
  #tf-builder .bl-item{display:flex;padding:8px 10px}
  #tf-builder .subtotal .lab{font-size:12px;text-transform:uppercase}
  #tf-builder .cart-btn{border:0;background:#f6f60b;color:#171a16;font-weight:800;padding:12px 16px}
  #tf-builder .preset-rail{display:flex;gap:12px;padding:24px 0 80px}
  #tf-builder .preset-card{flex:1;min-height:180px;border:1px solid #34393a;padding:12px}
  #tf-builder .preset-card .apply,#tf-builder .preset-card .info{min-height:44px}
  footer a{display:inline-block;padding:20px}
</style>
</head>
<body>
  <div class="ingredient-list" hidden>${items}</div>
  <div id="flavor-data-list"><div class="w-dyn-item"><span class="flavor-name">Mango</span><span class="flavor-price">0.5</span><span class="flavor-weight">1</span><span class="flavor-calories">0</span></div></div>
  <div id="tf-builder">
    <div class="tfb-hero"><div class="tfb-wrap"><h1>Build</h1></div></div>
    <input id="search" type="search"><div id="chips"></div>
    <div class="layout">
      <div class="catalog" id="catalog"></div>
      <aside class="summary">
        <div class="sum-scroll">
          <ul class="blend-list" id="blendList"></ul>
          <div class="flavor-label">Flavor</div>
          <div class="flavors" id="flavors"></div>
        </div>
        <div class="sum-foot">
          <div class="subtotal"><div class="lab">Subtotal</div><span id="subtotal"></span></div>
          <button class="cart-btn" id="addCart" type="button">Add to Cart</button>
        </div>
      </aside>
    </div>
    <div class="section-head"><h2>Start with a Tailor Fit blend</h2></div>
    <div class="preset-rail" id="presetRail">
      <div class="preset-card"><button type="button" class="apply">Load this blend</button><button type="button" class="info" aria-label="About this blend">i</button></div>
      <div class="preset-card"><button type="button" class="apply">Load this blend</button><button type="button" class="info" aria-label="About this blend">i</button></div>
    </div>
  </div>
  <footer><a href="/terms">Terms</a><a href="/privacy">Privacy</a></footer>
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
    const desktopBar = await page.evaluate(async () => {
      const foot = document.querySelector('.sum-foot');
      const summary = document.querySelector('.summary');
      const bar = document.getElementById('tfStickyBar');
      const shown = () => bar && !bar.hidden && getComputedStyle(bar).display !== 'none';
      const footOn = () => {
        const fr = foot.getBoundingClientRect();
        const sr = summary.getBoundingClientRect();
        const top = Math.max(0, sr.top);
        const bottom = Math.min(window.innerHeight, sr.bottom);
        return fr.height > 0 && fr.bottom > top && fr.top < bottom;
      };
      const coverCount = () => {
        if (!shown()) return 0;
        const b = bar.getBoundingClientRect();
        const sr = summary.getBoundingClientRect();
        let n = 0;
        for (const el of document.querySelectorAll('a, button, input, select, textarea, summary, [role="button"], [tabindex]')) {
          if (el.closest('#tfStickyBar')) continue;
          if (el.disabled || el.getAttribute('aria-hidden') === 'true') continue;
          const cs = getComputedStyle(el);
          if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') continue;
          if (cs.position === 'fixed') continue;
          const r = el.getBoundingClientRect();
          if (r.width < 1 || r.height < 1) continue;
          const cx = (r.left + r.right) / 2;
          const cy = (r.top + r.bottom) / 2;
          if (!(cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom)) continue;
          if (el.closest('.summary') && (cy < sr.top || cy > sr.bottom - 0.5 || cx < sr.left || cx > sr.right)) continue;
          n += 1;
        }
        return n;
      };
      window.scrollTo(0, 400);
      summary.scrollTop = 0;
      await new Promise((r) => setTimeout(r, 80));
      if (typeof updateStickyCartBar === 'function') updateStickyCartBar();
      const before = {
        exists: !!bar,
        shown: shown(),
        footOn: footOn(),
        clear: summary.classList.contains('tf-sticky-clear'),
        maxH: getComputedStyle(summary).maxHeight,
        covered: coverCount(),
      };
      summary.scrollTop = summary.scrollHeight;
      await new Promise((r) => setTimeout(r, 80));
      if (typeof updateStickyCartBar === 'function') updateStickyCartBar();
      const whenFootVisible = { shown: shown(), footOn: footOn(), covered: coverCount() };
      summary.scrollTop = 0;
      window.scrollTo(0, 400);
      await new Promise((r) => setTimeout(r, 80));
      if (typeof updateStickyCartBar === 'function') updateStickyCartBar();
      if (footOn()) {
        summary.scrollTop = 0;
        await new Promise((r) => setTimeout(r, 80));
        if (typeof updateStickyCartBar === 'function') updateStickyCartBar();
      }
      const overlapHits = [];
      const maxScroll = Math.max(document.documentElement.scrollHeight - window.innerHeight, 0);
      const maxInner = Math.max(summary.scrollHeight - summary.clientHeight, 0);
      for (let y = 0; y <= maxScroll; y += Math.max(80, Math.floor(maxScroll / 10) || 80)) {
        window.scrollTo(0, y);
        for (let s = 0; s <= maxInner; s += Math.max(60, Math.floor(maxInner / 8) || 60)) {
          summary.scrollTop = s;
          if (typeof updateStickyCartBar === 'function') updateStickyCartBar();
          await new Promise((r) => setTimeout(r, 16));
          const covered = coverCount();
          if (covered) overlapHits.push({ y, s, covered });
        }
      }
      const rail = document.getElementById('presetRail');
      rail.scrollIntoView({ block: 'end' });
      if (typeof updateStickyCartBar === 'function') updateStickyCartBar();
      await new Promise((r) => setTimeout(r, 80));
      const overRail = {
        shown: shown(),
        covered: coverCount(),
        applyUnder: (() => {
          if (!shown()) return false;
          const b = bar.getBoundingClientRect();
          return [...document.querySelectorAll('.preset-rail .apply, .preset-rail .info, footer a')].some((el) => {
            const r = el.getBoundingClientRect();
            const cx = (r.left + r.right) / 2;
            const cy = (r.top + r.bottom) / 2;
            return cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom;
          });
        })(),
      };
      summary.scrollTop = 0;
      window.scrollTo(0, 400);
      if (typeof updateStickyCartBar === 'function') updateStickyCartBar();
      await new Promise((r) => setTimeout(r, 80));
      const mirror = document.getElementById('tfStickyCart');
      const cart = document.getElementById('addCart');
      return {
        before,
        whenFootVisible,
        afterScroll: {
          shown: shown(),
          footOn: footOn(),
          hidden: bar.hidden,
          display: getComputedStyle(bar).display,
          position: getComputedStyle(bar).position,
          z: getComputedStyle(bar).zIndex,
          clear: summary.classList.contains('tf-sticky-clear'),
          covered: coverCount(),
        },
        overRail,
        overlapHits,
        amount: document.getElementById('tfStickyAmt')?.textContent || '',
        subtotal: document.getElementById('subtotal').textContent,
        label: bar?.querySelector('.lab')?.textContent || '',
        mirrorText: mirror?.textContent || '',
        cartText: cart.textContent,
        mirrorDisabled: !!mirror?.disabled,
        cartDisabled: !!cart.disabled,
        footPos: getComputedStyle(foot).position,
        namePrev: document.getElementById('tfBagName')?.previousElementSibling?.id || '',
      };
    });
    assert.strictEqual(desktopBar.before.exists, true, 'desktop sticky bar is created');
    assert.strictEqual(desktopBar.before.shown, true, 'desktop sticky bar can show while scrolling the builder');
    assert.strictEqual(desktopBar.before.clear, true, 'desktop summary reserves space above the sticky bar');
    assert.strictEqual(desktopBar.whenFootVisible.footOn, true, 'in-flow subtotal can be brought on screen');
    assert.strictEqual(desktopBar.whenFootVisible.shown, false, 'sticky bar hides while the in-flow subtotal is on screen');
    assert.strictEqual(desktopBar.afterScroll.footOn, false, 'scroll moves the in-flow subtotal off screen');
    assert.strictEqual(desktopBar.afterScroll.shown, true, 'desktop sticky bar shows while the in-flow subtotal is off screen');
    assert.strictEqual(desktopBar.afterScroll.position, 'fixed', 'desktop bar stays visible while scrolling');
    assert.ok(Number(desktopBar.afterScroll.z) < 9055, 'sticky bar stays below the tour overlay');
    assert.deepStrictEqual(desktopBar.overlapHits, [], 'no interactive control center sits under the sticky bar anywhere on the page');
    assert.strictEqual(desktopBar.afterScroll.covered, 0, 'sticky bar is clear of controls when shown');
    assert.strictEqual(desktopBar.overRail.shown, false, 'sticky bar hides once the page scrolls to the preset rail');
    assert.strictEqual(desktopBar.overRail.applyUnder, false, 'preset rail and footer controls are not under the bar');
    assert.strictEqual(desktopBar.label, 'Subtotal');
    assert.strictEqual(desktopBar.amount, desktopBar.subtotal, 'bar mirrors the in-flow subtotal');
    assert.strictEqual(desktopBar.mirrorText, desktopBar.cartText, 'bar mirrors the Add to Cart label');
    assert.strictEqual(desktopBar.mirrorDisabled, desktopBar.cartDisabled, 'bar mirrors Add to Cart disabled state');
    assert.notStrictEqual(desktopBar.footPos, 'fixed', 'in-flow subtotal stays in normal flow');
    assert.strictEqual(desktopBar.namePrev, 'flavors', 'name section stays below the flavor picker');
    const replayClear = await page.evaluate(() => {
      const bar = document.getElementById('tfStickyBar');
      const replay = document.querySelector('.tfc-replay');
      if (!bar || bar.hidden || !replay) return true;
      const a = replay.getBoundingClientRect();
      const b = bar.getBoundingClientRect();
      return a.bottom <= b.top || a.top >= b.bottom || a.right <= b.left || a.left >= b.right;
    });
    assert.strictEqual(replayClear, true, 'sticky bar does not cover How this works');
    await page.click('.tfc-replay');
    await page.waitForSelector('.tfc-pop');
    const tourAbove = await page.evaluate(() => {
      const pop = document.querySelector('.tfc-pop');
      const bar = document.getElementById('tfStickyBar');
      return Number(getComputedStyle(pop).zIndex) > Number(getComputedStyle(bar).zIndex || 0);
    });
    assert.strictEqual(tourAbove, true, 'tour overlay stays above the sticky bar');

    await page.setViewportSize({ width: 991, height: 800 });
    await page.waitForTimeout(80);
    const tablet = await page.evaluate(() => {
      const bar = document.getElementById('tfStickyBar');
      const foot = document.querySelector('.sum-foot');
      const summary = document.querySelector('.summary');
      return {
        display: getComputedStyle(bar).display,
        pad: getComputedStyle(document.getElementById('tf-builder')).paddingBottom,
        footPos: getComputedStyle(foot).position,
        footDisplay: getComputedStyle(foot).display,
        clear: summary.classList.contains('tf-sticky-clear'),
        maxH: getComputedStyle(summary).maxHeight,
      };
    });
    assert.strictEqual(tablet.display, 'none', 'tablet width hides the sticky bar');
    assert.strictEqual(tablet.pad, '0px', 'tablet width adds no sticky-bar padding');
    assert.strictEqual(tablet.clear, false, 'tablet width does not reserve sticky-bar space on the summary');
    assert.notStrictEqual(tablet.footPos, 'fixed', 'tablet subtotal stays in normal flow');
    assert.notStrictEqual(tablet.footPos, 'sticky', 'tablet subtotal is not sticky');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(80);
    const phone = await page.evaluate(() => {
      const bar = document.getElementById('tfStickyBar');
      const foot = document.querySelector('.sum-foot');
      const summary = document.querySelector('.summary');
      return {
        display: getComputedStyle(bar).display,
        pad: getComputedStyle(document.getElementById('tf-builder')).paddingBottom,
        footPos: getComputedStyle(foot).position,
        clear: summary.classList.contains('tf-sticky-clear'),
      };
    });
    assert.strictEqual(phone.display, 'none', 'phone width hides the sticky bar');
    assert.strictEqual(phone.pad, '0px', 'phone width adds no sticky-bar padding');
    assert.strictEqual(phone.clear, false, 'phone width does not reserve sticky-bar space on the summary');
    assert.notStrictEqual(phone.footPos, 'fixed', 'phone subtotal stays in normal flow');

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
