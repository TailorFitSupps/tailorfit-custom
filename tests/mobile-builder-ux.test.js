// Phone builder UX (Findings #7 sticky ATC, #8 preset rail).
// Static contracts + Playwright smoke at 390×844.
// Run: node tests/mobile-builder-ux.test.js

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'custom-supplement.js'), 'utf8');

const cssStart = src.indexOf("s.id='tfp-styles'");
assert.ok(cssStart !== -1, 'injectPresetCSS present');
const cssBlock = src.slice(cssStart, cssStart + 1600);

// Finding #8 — stacked phone rail (beat Webflow overflow-x:auto)
assert.ok(
  /overflow-x:\s*visible\s*!important/.test(cssBlock),
  'phone preset rail must force overflow-x:visible over Webflow embed'
);
assert.ok(
  /flex-direction:\s*column\s*!important/.test(cssBlock),
  'phone preset rail stacks vertically'
);
assert.ok(
  !/#tf-builder \.preset-card \.apply\{display:none\}/.test(cssBlock),
  'Load this blend must not be display:none on phones'
);
assert.ok(
  /\.apply\{display:block/.test(cssBlock),
  'Load this blend visible on phones'
);
assert.ok(
  /width:44px;height:44px/.test(cssBlock),
  'phone info button is 44x44 touch target'
);

// Finding #7 — sticky FAB switches to Add to Cart when blend is ready
assert.ok(src.includes('function syncMobileStickyCta'), 'syncMobileStickyCta present');
assert.ok(src.includes("fab.dataset.tfCta='cart'"), 'sticky CTA cart mode');
assert.ok(
  src.includes("fab.dataset.tfCta='ingredients'"),
  'sticky CTA ingredients mode'
);
assert.ok(
  src.includes('Add to Cart · $${priceShown}'),
  'sticky ATC label includes price'
);
assert.ok(src.includes('syncMobileStickyCta(ok, priceShown)'), 'updateStats syncs sticky CTA');
assert.ok(
  src.includes("dataset.tfCta==='cart'") && src.includes('addToCart()'),
  'openCatalog click routes to addToCart when ready'
);

const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    /* Mimic live Webflow embed that previously won over head-injected CSS */
    #tf-builder .preset-rail{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(210px,1fr);gap:14px;overflow-x:auto;padding:4px 2px 12px;scroll-snap-type:x mandatory}
    #tf-builder .preset-card{scroll-snap-align:start;background:#1f2323;border:1px solid #34393a;border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:8px;position:relative;overflow:hidden}
    #tf-builder .preset-card .apply{margin-top:6px;border:none;background:#2f6f66;color:#fff;font-weight:800;padding:11px;border-radius:999px}
    .tf-catalog-fab{display:none}
    @media (max-width:900px){
      .tf-catalog-fab{display:flex;align-items:center;justify-content:center;gap:10px;position:fixed;left:16px;right:16px;bottom:16px;z-index:9040;border:none;background:#2f6f66;color:#fff;font-weight:900;font-size:15px;text-transform:uppercase;padding:16px;border-radius:999px}
      .tf-catalog-fab .fab-count{background:#f6f60b;color:#171a16;border-radius:999px;min-width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:900;padding:0 6px}
    }
  </style>
</head>
<body>
  <div class="ingredient-list" hidden>
    <div class="ingredient-item" data-name="Creatine Monohydrate" data-description="Strength" data-category="Creatine" data-supplement-type="daily" data-min="1" data-max="10" data-steps="10" data-suggested-dosage="5" data-price="0.02" data-cost-per-gram="0.02" data-calories="0"></div>
    <div class="ingredient-item" data-name="Caffeine" data-description="Alertness" data-category="Energy &amp; Focus" data-supplement-type="pre" data-min="0.05" data-max="0.4" data-steps="8" data-suggested-dosage="0.2" data-price="0.02" data-cost-per-gram="0.02" data-calories="0"></div>
    <div class="ingredient-item" data-name="Beta Alanine" data-description="Endurance" data-category="Specialty Ingredients" data-supplement-type="pre" data-min="1" data-max="5" data-steps="5" data-suggested-dosage="3" data-price="0.02" data-cost-per-gram="0.02" data-calories="0"></div>
  </div>
  <div id="flavor-data-list" hidden>
    <div class="w-dyn-item">
      <div class="flavor-name">Berry</div>
      <div class="flavor-price">2</div>
      <div class="flavor-weight">1</div>
      <div class="flavor-calories">5</div>
      <div class="flavor-sweet-pillar">0</div>
      <div class="flavor-sour-pillar">0</div>
      <div class="flavor-salty-pillar">0</div>
      <div class="flavor-bitter-pillar">0</div>
      <div class="flavor-earthy-pillar">0</div>
      <div class="flavor-color">#7e8585</div>
    </div>
  </div>
  <div class="preset-item" hidden data-name="Electrolytes" data-slug="electrolytes" data-ingredient-amounts="1,1,1" data-supplement-type="pre" data-description="Hydration blend."></div>
  <div id="tf-builder">
    <div class="preset-rail" id="presetRail"></div>
    <input id="search" type="search">
    <div id="chips"></div>
    <div id="catalog"></div>
    <div id="flavors"></div>
    <ul id="blendList"></ul>
    <div id="progBar"></div>
    <div id="progNote"></div>
    <div id="servingSize"></div>
    <div id="calories"></div>
    <div id="subtotal"></div>
    <div id="perServ"></div>
    <button class="cart-btn" id="addCart" disabled>Add to Cart</button>
  </div>
  <button class="tf-catalog-fab" id="openCatalog">+ Add ingredients<span class="fab-count" id="fabCount" style="display:none">0</span></button>
  <script src="/custom-supplement.js" defer></script>
</body>
</html>`;

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
}

async function main() {
  const { chromium } = require('playwright');
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    if (url === '/custom-supplement.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      res.end(src);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await listen(server);
  const port = server.address().port;
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err));
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
    assert.deepStrictEqual(pageErrors, [], 'builder script threw during init');

    const rail = await page.evaluate(() => {
      const el = document.getElementById('presetRail');
      const cs = getComputedStyle(el);
      const apply = el.querySelector('.apply');
      const info = el.querySelector('.info');
      const applyBox = apply.getBoundingClientRect();
      const infoBox = info.getBoundingClientRect();
      return {
        display: cs.display,
        flexDirection: cs.flexDirection,
        overflowX: cs.overflowX,
        applyDisplay: getComputedStyle(apply).display,
        applyW: applyBox.width,
        applyH: applyBox.height,
        infoW: infoBox.width,
        infoH: infoBox.height,
        applyText: apply.textContent.trim(),
      };
    });
    assert.strictEqual(rail.display, 'flex', 'rail stacks as flex');
    assert.strictEqual(rail.flexDirection, 'column', 'rail is column');
    assert.ok(rail.overflowX === 'visible' || rail.overflowX === 'clip', `overflow-x=${rail.overflowX}`);
    assert.strictEqual(rail.applyDisplay, 'block', 'Load this blend visible');
    assert.ok(rail.applyW > 40 && rail.applyH > 20, `apply size ${rail.applyW}x${rail.applyH}`);
    assert.ok(rail.infoW >= 44 && rail.infoH >= 44, `info ${rail.infoW}x${rail.infoH}`);
    assert.strictEqual(rail.applyText, 'Load this blend');

    const fabBefore = await page.evaluate(() => {
      const fab = document.getElementById('openCatalog');
      return {
        mode: fab.dataset.tfCta || '',
        label: (fab.querySelector('.tf-fab-label') || fab).textContent.replace(/\d+$/, '').trim(),
        text: fab.textContent.trim(),
      };
    });
    assert.ok(
      fabBefore.mode === 'ingredients' || fabBefore.text.includes('Add ingredients'),
      `expected ingredients sticky, got mode=${fabBefore.mode} text=${fabBefore.text}`
    );

    // Build a ready blend: 3 ingredients + flavor
    for (const name of ['Creatine Monohydrate', 'Caffeine', 'Beta Alanine']) {
      await page.locator(`#catalog .icard[data-name="${name}"] .add`).click();
      await page.locator(`#catalog .icard[data-name="${name}"] .confirm`).click();
    }
    await page.locator('#flavors .fl[data-f="Berry"]').click();

    const ready = await page.evaluate(() => {
      const fab = document.getElementById('openCatalog');
      const btn = document.getElementById('addCart');
      return {
        mode: fab.dataset.tfCta || '',
        fabText: fab.textContent.trim(),
        fabDisabled: fab.disabled,
        cartDisabled: btn.disabled,
        cartText: btn.textContent.trim(),
      };
    });

    assert.strictEqual(ready.mode, 'cart', 'sticky CTA switches to cart when ready');
    assert.ok(ready.fabText.includes('Add to Cart'), `sticky label: ${ready.fabText}`);
    assert.strictEqual(ready.cartDisabled, false, 'summary Add to Cart enabled');
    assert.ok(ready.cartText.includes('Add to Cart'), `summary label: ${ready.cartText}`);

    console.log('mobile-builder-ux.test.js: ok');
    console.log(
      `rail overflow-x=${rail.overflowX}; apply ${Math.round(rail.applyW)}x${Math.round(rail.applyH)}; info ${Math.round(rail.infoW)}x${Math.round(rail.infoH)}; sticky="${ready.fabText}"`
    );
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
