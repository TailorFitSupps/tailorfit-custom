// Builder-on-phones Phase 2: Undo, Clear, Replace confirm, dose ±, search descriptions.
// Run from the repo root after npm install:
//   node tests/builder-phones-phase2.test.js

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'custom-supplement.js'), 'utf8');

assert.ok(src.includes('const TF_STRINGS = {'), 'TF_STRINGS present');
assert.ok(src.includes("UNDO_LABEL: 'Undo'"), 'UNDO_LABEL');
assert.ok(src.includes("UNDO_DONE_TOAST: 'Back in your blend'"), 'UNDO_DONE_TOAST');
assert.ok(src.includes("CLEAR_BLEND_LABEL: 'Clear blend'"), 'CLEAR_BLEND_LABEL');
assert.ok(src.includes("CLEAR_DONE_TOAST: 'Blend cleared'"), 'CLEAR_DONE_TOAST');
assert.ok(src.includes("REPLACE_CONFIRM_TITLE: 'Replace your blend?'"), 'REPLACE_CONFIRM_TITLE');
assert.ok(src.includes("REPLACE_CONFIRM_YES: 'Replace it'"), 'REPLACE_CONFIRM_YES');
assert.ok(src.includes("REPLACE_CONFIRM_NO: 'Keep mine'"), 'REPLACE_CONFIRM_NO');
assert.ok(src.includes("DOSE_DECREASE_ARIA: 'Decrease {name} dose'"), 'DOSE_DECREASE_ARIA');
assert.ok(src.includes("DOSE_INCREASE_ARIA: 'Increase {name} dose'"), 'DOSE_INCREASE_ARIA');
assert.ok(!/\[\[[^\]]+\]\]/.test(src.match(/const TF_STRINGS = \{[\s\S]*?\n\};/)[0]), 'no placeholders in TF_STRINGS');

const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    .tf-toast-wrap{pointer-events:none;position:fixed;left:12px;right:12px;bottom:24px;z-index:99999}
    #toasts .toast{background:#1f2323;color:#fff;padding:12px 14px;border-radius:12px;margin-top:8px}
    #tf-builder .icard .editor{display:none}
    #tf-builder .icard.open .editor{display:block}
    #tf-builder .bl-item{display:flex}
  </style>
</head>
<body>
  <div class="ingredient-list" hidden>
    <div class="ingredient-item" data-name="Creatine Monohydrate" data-description="Strength and power support" data-category="Creatine" data-supplement-type="daily" data-min="1" data-max="10" data-steps="10" data-suggested-dosage="5" data-price="0.02" data-cost-per-gram="0.02" data-calories="0"></div>
    <div class="ingredient-item" data-name="Caffeine" data-description="Alertness" data-category="Energy &amp; Focus" data-supplement-type="pre" data-min="0.05" data-max="0.4" data-steps="8" data-suggested-dosage="0.2" data-price="0.02" data-cost-per-gram="0.02" data-calories="0"></div>
    <div class="ingredient-item" data-name="Beta Alanine" data-description="Endurance buffer for hard sets" data-category="Specialty Ingredients" data-supplement-type="pre" data-min="1" data-max="5" data-steps="5" data-suggested-dosage="3" data-price="0.02" data-cost-per-gram="0.02" data-calories="0"></div>
    <div class="ingredient-item" data-name="Citrulline" data-description="Pump support" data-category="Amino Acids" data-supplement-type="pre" data-min="1" data-max="8" data-steps="8" data-suggested-dosage="6" data-price="0.02" data-cost-per-gram="0.02" data-calories="0"></div>
  </div>
  <div id="flavor-data-list" hidden>
    <div class="w-dyn-item">
      <div class="flavor-name">Berry</div>
      <div class="flavor-price">2</div>
      <div class="flavor-weight">1</div>
      <div class="flavor-calories">5</div>
      <div class="flavor-color">#7e8585</div>
    </div>
    <div class="w-dyn-item">
      <div class="flavor-name">Mango</div>
      <div class="flavor-price">0.5</div>
      <div class="flavor-weight">1</div>
      <div class="flavor-calories">0</div>
      <div class="flavor-color">#f6a623</div>
    </div>
  </div>
  <div class="preset-item" hidden data-name="Electrolytes" data-slug="electrolytes" data-ingredient-amounts="4,0.25,2" data-supplement-type="pre" data-description="Hydration blend.">
    <div class="preset-ingredient" data-name="Creatine Monohydrate"></div>
    <div class="preset-ingredient" data-name="Caffeine"></div>
    <div class="preset-ingredient" data-name="Beta Alanine"></div>
  </div>
  <div id="tf-builder">
    <div class="preset-rail" id="presetRail"></div>
    <div id="userPresets"></div>
    <input id="search" type="search">
    <div id="chips"></div>
    <div id="catalog"></div>
    <div id="flavors"></div>
    <h2>Your Blend</h2>
    <ul id="blendList"></ul>
    <span id="servingSize"></span>
    <span id="calories"></span>
    <span id="subtotal"></span>
    <button id="addCart" type="button">Add to Cart</button>
  </div>
  <div class="tf-toast-wrap"><div id="toasts"></div></div>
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
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => typeof addToBlend === 'function');

  async function seedBlend() {
    return page.evaluate(() => {
      selected = [
        { name: 'Creatine Monohydrate', dosage: 5 },
        { name: 'Caffeine', dosage: 0.2 },
        { name: 'Beta Alanine', dosage: 3 },
      ];
      flavor = 'Berry';
      renderCatalog();
      renderFlavors();
      renderSummary();
      return {
        selected: selected.map((s) => ({ ...s })),
        flavor,
        payload: JSON.stringify(buildSignPayload()),
        price: document.getElementById('subtotal').textContent,
        serving: document.getElementById('servingSize').textContent,
      };
    });
  }

  const baseline = await seedBlend();
  assert.deepStrictEqual(errors, [], 'init errors: ' + errors.join('; '));

  // ---- F1 Undo after remove ----
  {
    await page.click('.bl-item[data-name="Caffeine"] .rm');
    const afterRemove = await page.evaluate(() => ({
      names: selected.map((s) => s.name),
      toast: document.querySelector('#toasts .tf-action-toast .tf-toast-msg')?.textContent || '',
      btn: document.querySelector('#toasts .tf-toast-action')?.textContent || '',
      btnH: document.querySelector('#toasts .tf-toast-action')?.getBoundingClientRect().height || 0,
    }));
    assert.deepStrictEqual(afterRemove.names, ['Creatine Monohydrate', 'Beta Alanine']);
    assert.strictEqual(afterRemove.toast, 'Removed Caffeine');
    assert.strictEqual(afterRemove.btn, 'Undo');
    assert.ok(afterRemove.btnH >= 44, 'undo button >= 44px');

    const hit = await page.evaluate(() => {
      const btn = document.querySelector('#toasts .tf-toast-action');
      const r = btn.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const top = document.elementFromPoint(x, y);
      return { ok: top === btn || btn.contains(top), tag: top && top.className };
    });
    assert.ok(hit.ok, 'elementFromPoint hits undo button, got ' + hit.tag);

    await page.click('#toasts .tf-toast-action');
    const restored = await page.evaluate(() => ({
      selected: selected.map((s) => ({ name: s.name, dosage: s.dosage })),
      flavor,
      toast: Array.from(document.querySelectorAll('#toasts .toast')).map((t) => t.textContent).join('|'),
    }));
    assert.deepStrictEqual(restored.selected, baseline.selected);
    assert.strictEqual(restored.flavor, 'Berry');
    assert.ok(restored.toast.includes('Back in your blend'), 'undo done toast');
  }

  // ---- F2 Clear then Undo ----
  {
    await seedBlend();
    const clearVisible = await page.evaluate(() => {
      const btn = document.getElementById('tfClearBlend');
      return {
        text: btn?.textContent,
        hidden: btn?.hidden,
        h: btn?.getBoundingClientRect().height || 0,
        nextToHeading: !!btn?.closest('#tfBlendHead')?.textContent.includes('Your Blend'),
      };
    });
    assert.strictEqual(clearVisible.text, 'Clear blend');
    assert.strictEqual(clearVisible.hidden, false);
    assert.ok(clearVisible.h >= 44, 'clear button >= 44px');
    assert.ok(clearVisible.nextToHeading, 'clear sits with Your Blend heading');

    await page.click('#tfClearBlend');
    const cleared = await page.evaluate(() => ({
      n: selected.length,
      flavor,
      toast: document.querySelector('#toasts .tf-action-toast .tf-toast-msg')?.textContent || '',
      clearHidden: document.getElementById('tfClearBlend')?.hidden,
    }));
    assert.strictEqual(cleared.n, 0);
    assert.strictEqual(cleared.flavor, 'Berry');
    assert.strictEqual(cleared.toast, 'Blend cleared');
    assert.strictEqual(cleared.clearHidden, true);

    await page.click('#toasts .tf-toast-action');
    const back = await page.evaluate(() => ({
      selected: selected.map((s) => ({ name: s.name, dosage: s.dosage })),
      flavor,
    }));
    assert.deepStrictEqual(back.selected, baseline.selected);
    assert.strictEqual(back.flavor, 'Berry');
  }

  // ---- F3 Replace confirm (all 3 entry points) ----
  async function assertReplaceFlow(entry) {
    await seedBlend();
    const before = await page.evaluate(() => selected.map((s) => ({ name: s.name, dosage: s.dosage })));

    if (entry === 'preset') {
      await page.click('.preset-card[data-i="0"]');
    } else if (entry === 'user') {
      await page.evaluate(() => {
        loadUserPreset('1', {
          name: 'My Pump',
          flavor: 'Mango',
          ingredients: [
            { name: 'Citrulline', dosage: 6 },
            { name: 'Caffeine', dosage: 0.2 },
            { name: 'Beta Alanine', dosage: 3 },
          ],
        }, document.getElementById('addCart'));
      });
    } else if (entry === 'last') {
      await page.evaluate(() => {
        loadLastOrderFromItem({
          name: 'Custom Blend · Berry',
          code: 'tf-custom',
          options: [
            { name: 'Ingredient1', value: 'Citrulline - 6.00g' },
            { name: 'Ingredient2', value: 'Caffeine - 200mg' },
            { name: 'Ingredient3', value: 'Beta Alanine - 3.00g' },
            { name: 'Flavor', value: 'Mango' },
          ],
        }, document.getElementById('addCart'));
      });
    }

    await page.waitForSelector('#tfm-replace.open');
    const dialog = await page.evaluate(() => ({
      title: document.querySelector('#tfm-replace-title')?.textContent,
      body: document.querySelector('#tfm-replace .tfm-replace-body')?.textContent,
      yes: document.querySelector('[data-tfm-replace-yes]')?.textContent,
      no: document.querySelector('[data-tfm-replace-no]')?.textContent,
    }));
    assert.strictEqual(dialog.title, 'Replace your blend?');
    assert.ok(/swaps out the 3 ingredients/.test(dialog.body), dialog.body);
    assert.strictEqual(dialog.yes, 'Replace it');
    assert.strictEqual(dialog.no, 'Keep mine');

    await page.click('[data-tfm-replace-no]');
    await page.waitForFunction(() => !document.getElementById('tfm-replace')?.classList.contains('open'));
    const kept = await page.evaluate(() => selected.map((s) => ({ name: s.name, dosage: s.dosage })));
    assert.deepStrictEqual(kept, before, entry + ' No keeps blend');

    if (entry === 'preset') await page.click('.preset-card[data-i="0"]');
    else if (entry === 'user') {
      await page.evaluate(() => {
        loadUserPreset('1', {
          name: 'My Pump',
          flavor: 'Mango',
          ingredients: [
            { name: 'Citrulline', dosage: 6 },
            { name: 'Caffeine', dosage: 0.2 },
            { name: 'Beta Alanine', dosage: 3 },
          ],
        });
      });
    } else {
      await page.evaluate(() => {
        loadLastOrderFromItem({
          name: 'Custom Blend · Berry',
          code: 'tf-custom',
          options: [
            { name: 'Ingredient1', value: 'Citrulline - 6.00g' },
            { name: 'Ingredient2', value: 'Caffeine - 200mg' },
            { name: 'Ingredient3', value: 'Beta Alanine - 3.00g' },
            { name: 'Flavor', value: 'Mango' },
          ],
        });
      });
    }
    await page.waitForSelector('#tfm-replace.open');
    await page.click('[data-tfm-replace-yes]');
    await page.waitForFunction(() => !document.getElementById('tfm-replace')?.classList.contains('open'));
    const replaced = await page.evaluate(() => ({
      names: selected.map((s) => s.name),
      flavor,
    }));
    if (entry === 'preset') {
      assert.deepStrictEqual(
        await page.evaluate(() => selected.map((s) => ({ name: s.name, dosage: s.dosage }))),
        [
          { name: 'Creatine Monohydrate', dosage: 4 },
          { name: 'Caffeine', dosage: 0.25 },
          { name: 'Beta Alanine', dosage: 2 },
        ]
      );
      assert.strictEqual(replaced.flavor, 'Berry');
    } else {
      assert.ok(replaced.names.includes('Citrulline'), entry + ' yes replaces');
      assert.strictEqual(replaced.flavor, 'Mango');
    }
  }

  await assertReplaceFlow('preset');
  await assertReplaceFlow('user');
  await assertReplaceFlow('last');

  // Empty blend = no dialog
  {
    await page.evaluate(() => {
      selected = [];
      flavor = null;
      renderSummary();
      applyPreset(PRESETS[0]);
    });
    await page.waitForTimeout(50);
    const open = await page.evaluate(() => document.getElementById('tfm-replace')?.classList.contains('open'));
    assert.strictEqual(open, false, 'empty blend skips dialog');
    const n = await page.evaluate(() => selected.length);
    assert.strictEqual(n, 3);
  }

  // Same blend reloaded = no dialog
  {
    await page.evaluate(() => {
      selected = [
        { name: 'Creatine Monohydrate', dosage: 4 },
        { name: 'Caffeine', dosage: 0.25 },
        { name: 'Beta Alanine', dosage: 2 },
      ];
      flavor = 'Berry';
      renderCatalog();
      renderFlavors();
      renderSummary();
      applyPreset(PRESETS[0]);
    });
    await page.waitForTimeout(50);
    const open = await page.evaluate(() => document.getElementById('tfm-replace')?.classList.contains('open'));
    assert.strictEqual(open, false, 'same blend skips dialog');
  }

  // Singular body copy
  {
    await page.evaluate(() => {
      selected = [{ name: 'Caffeine', dosage: 0.2 }];
      flavor = 'Berry';
      renderSummary();
      loadUserPreset('1', {
        name: 'Solo',
        ingredients: [{ name: 'Creatine Monohydrate', dosage: 5 }],
      });
    });
    await page.waitForSelector('#tfm-replace.open');
    const body = await page.$eval('#tfm-replace .tfm-replace-body', (el) => el.textContent);
    assert.strictEqual(
      body,
      "Loading Solo swaps out the 1 ingredient you've picked."
    );
    await page.click('[data-tfm-replace-no]');
  }

  // ---- F4 dose ± ----
  {
    await seedBlend();
    await page.click('.bl-item[data-name="Creatine Monohydrate"] .edit');
    const before = await page.evaluate(() => ({
      dose: selected.find((s) => s.name === 'Creatine Monohydrate').dosage,
      price: document.getElementById('subtotal').textContent,
      serving: document.getElementById('servingSize').textContent,
      step: parseFloat(document.querySelector('.bl-item[data-name="Creatine Monohydrate"] input[type=range]').step),
      min: parseFloat(document.querySelector('.bl-item[data-name="Creatine Monohydrate"] input[type=range]').min),
      max: parseFloat(document.querySelector('.bl-item[data-name="Creatine Monohydrate"] input[type=range]').max),
    }));
    assert.strictEqual(before.dose, 5);
    assert.strictEqual(before.step, 1);

    await page.click('.bl-item[data-name="Creatine Monohydrate"] .dose-inc');
    const up = await page.evaluate(() => ({
      dose: selected.find((s) => s.name === 'Creatine Monohydrate').dosage,
      price: document.getElementById('subtotal').textContent,
      serving: document.getElementById('servingSize').textContent,
      label: document.querySelector('.bl-item[data-name="Creatine Monohydrate"] .ds')?.textContent,
    }));
    assert.strictEqual(up.dose, 6);
    assert.notStrictEqual(up.price, before.price);
    assert.notStrictEqual(up.serving, before.serving);
    assert.strictEqual(up.label, '6.00g');

    // Clamp at max
    await page.evaluate(() => {
      const item = document.querySelector('.bl-item[data-name="Creatine Monohydrate"]');
      const range = item.querySelector('input[type=range]');
      range.value = range.max;
      range.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const atMax = await page.evaluate(() => ({
      dose: selected.find((s) => s.name === 'Creatine Monohydrate').dosage,
      incDisabled: document.querySelector('.bl-item[data-name="Creatine Monohydrate"] .dose-inc').disabled,
      decDisabled: document.querySelector('.bl-item[data-name="Creatine Monohydrate"] .dose-dec').disabled,
    }));
    assert.strictEqual(atMax.dose, 10);
    assert.strictEqual(atMax.incDisabled, true);
    assert.strictEqual(atMax.decDisabled, false);
    await page.evaluate(() => document.querySelector('.bl-item[data-name="Creatine Monohydrate"] .dose-inc').click());
    const stillMax = await page.evaluate(() => selected.find((s) => s.name === 'Creatine Monohydrate').dosage);
    assert.strictEqual(stillMax, 10);

    await page.evaluate(() => {
      const item = document.querySelector('.bl-item[data-name="Creatine Monohydrate"]');
      const range = item.querySelector('input[type=range]');
      range.value = range.min;
      range.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const atMin = await page.evaluate(() => ({
      dose: selected.find((s) => s.name === 'Creatine Monohydrate').dosage,
      decDisabled: document.querySelector('.bl-item[data-name="Creatine Monohydrate"] .dose-dec').disabled,
    }));
    assert.strictEqual(atMin.dose, 1);
    assert.strictEqual(atMin.decDisabled, true);
    await page.evaluate(() => document.querySelector('.bl-item[data-name="Creatine Monohydrate"] .dose-dec').click());
    const stillMin = await page.evaluate(() => selected.find((s) => s.name === 'Creatine Monohydrate').dosage);
    assert.strictEqual(stillMin, 1);

    // Catalog card stepper also wired
    await page.click('.icard[data-name="Citrulline"] .add');
    await page.waitForSelector('.icard[data-name="Citrulline"].open');
    const cardStep = await page.evaluate(() => {
      const card = document.querySelector('.icard[data-name="Citrulline"]');
      const range = card.querySelector('input[type=range]');
      const before = parseFloat(range.value);
      card.querySelector('.dose-inc').click();
      return { before, after: parseFloat(range.value), step: parseFloat(range.step) };
    });
    assert.ok(Math.abs(cardStep.after - (cardStep.before + cardStep.step)) < 1e-9, 'catalog + steps one step');
  }

  // ---- F6 search descriptions ----
  {
    await page.fill('#search', 'buffer');
    const descHit = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#catalog .icard')).map((c) => c.dataset.name)
    );
    assert.deepStrictEqual(descHit, ['Beta Alanine'], 'description-only word finds ingredient');

    await page.fill('#search', 'creatine');
    const creat = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#catalog .icard')).map((c) => c.dataset.name)
    );
    assert.strictEqual(creat[0], 'Creatine Monohydrate', 'creatine name match first');

    await page.fill('#search', 'zzz');
    const zzz = await page.evaluate(() => document.getElementById('catalog').textContent);
    assert.ok(zzz.includes('No ingredients match “zzz”.'), 'zzz no-match message');
  }

  // ---- Cart payload byte-identical for fixed blend ----
  {
    const after = await seedBlend();
    assert.strictEqual(after.payload, baseline.payload, 'Add to Cart payload byte-identical for fixed blend');
    const expected = JSON.stringify({
      build: {
        ingredients: [
          { name: 'Creatine Monohydrate', dosage: 5 },
          { name: 'Caffeine', dosage: 0.2 },
          { name: 'Beta Alanine', dosage: 3 },
        ],
        flavor: 'Berry',
        displayPrice: after.payload.match(/"displayPrice":"([^"]+)"/)[1],
      },
    });
    assert.strictEqual(after.payload, expected);
  }

  assert.deepStrictEqual(errors, [], 'no page errors: ' + errors.join('; '));
  await browser.close();
  server.close();
  console.log('builder-phones-phase2.test.js: ok');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
