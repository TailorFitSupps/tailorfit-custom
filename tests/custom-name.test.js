// Builder-side custom bag name logic: cleaner, possessive, 15-grapheme cap, Mix default, payload fields.
// Runs the REAL helpers extracted from custom-supplement.js (between tf-name:pure markers).
// Vectors: tests/custom-name-vectors.json (shared with UserPresets PR1).
// Run: node tests/custom-name.test.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'custom-supplement.js'), 'utf8');
const vectors_all = JSON.parse(fs.readFileSync(path.join(__dirname, 'custom-name-vectors.json'), 'utf8'));
const vectors = vectors_all.vectors;

const m = src.match(/\/\* tf-name:pure:begin[^\n]*\*\/([\s\S]*?)\/\* tf-name:pure:end \*\//);
assert.ok(m, 'pure block markers present');
assert.ok(!/\b(document|window|localStorage|fetch|console)\b/.test(m[1]), 'pure block has no DOM, storage, network or logging');

const consts = src.match(/const CUSTOM_NAME_MAX_CHARS = (\d+);/);
assert.strictEqual(consts && consts[1], '15', 'cap constant is 15');
assert.ok(src.includes("const CUSTOM_NAME_SUFFIXES = Object.freeze(['Pre', 'Post', 'Mix']);"));
assert.ok(src.includes("const CUSTOM_NAME_DEFAULT_SUFFIX = 'Mix';"), 'Mix is the default pick (Bret override)');

const ctx = vm.createContext({ Intl });
vm.runInContext(
  "const CUSTOM_NAME_MAX_CHARS = 15; const CUSTOM_NAME_SUFFIXES = Object.freeze(['Pre','Post','Mix']);" +
    m[1] +
    ';this.api={cleanCustomName,displayNameValue,filterNameInput,nameStripsChars,possessiveName,composeBagName,fillBagNameTemplate,bagNameBuildFields,bagNameBlock,nameGraphemeCount,capNameGraphemes};',
  ctx
);
const api = ctx.api;

const compose = (name, suffix) => api.composeBagName(api.cleanCustomName(name), suffix);

function materialize(input) {
  const out = { ...input };
  if (out.customName && typeof out.customName === 'object') out.customName = out.customName.repeat.repeat(out.customName.times);
  return out;
}
const firstGraphemes = (str, n) => Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(str), (x) => x.segment).slice(0, n).join('');

// Shared with UserPresets PR 1 (byte-identical file). Server-only expectations (params, code, signature, deny-list,
// golden URL) are not asserted here; the builder-side reading of each outcome is:
//   name      -> same cleaned name part + suffix composes to the signed name
//   fallback  -> the builder sends no name fields (blank name is blocked inline when the box is ticked)
//   status400 -> the builder never sends it: over-long names are capped to 15 graphemes in the field and payload,
//                invalid / missing suffix is not sendable.
for (const v of vectors) {
  const input = materialize(v.input);
  const st = { on: input.nameOnBag === true, name: typeof input.customName === 'string' ? input.customName : '', suffix: input.suffix };
  const fields = api.bagNameBuildFields(st);
  const e = v.expect;
  if (e.name !== undefined) {
    assert.ok(fields, `${v.id}: named path`);
    assert.deepStrictEqual(Object.keys(fields).sort(), ['customName', 'nameOnBag', 'suffix'], `${v.id}: only name fields are sent`);
    const composed = api.composeBagName(fields.customName, fields.suffix);
    assert.strictEqual(composed, e.name, `${v.id}: composed name`);
    if (e.nameIsNfc) assert.strictEqual(composed, composed.normalize('NFC'), `${v.id}: NFC`);
    assert.ok(api.nameGraphemeCount(fields.customName) <= 15, `${v.id}: sent name part within cap`);
  } else if (e.fallback) {
    assert.strictEqual(fields, null, `${v.id}: fallback sends no name fields`);
  } else if (e.status === 400) {
    const overLong = st.on && (e.error === 'Name is too long (max 15 characters)' || st.name.length > 100);
    if (overLong) {
      const cleaned = api.cleanCustomName(st.name);
      assert.ok(api.nameGraphemeCount(cleaned) <= 15, `${v.id}: builder never sends > 15 graphemes`);
      assert.ok(api.nameGraphemeCount(api.displayNameValue(st.name)) <= 15, `${v.id}: field never shows > 15`);
      const uncapped = api.filterNameInput(st.name).trim();
      assert.strictEqual(cleaned, firstGraphemes(uncapped.replace(/\s*'s?\s*(?:pre|post|mix)$/i, '').replace(/'s?$/i, '').trim(), 15), `${v.id}: capped by dropping from the end`);
    } else {
      assert.strictEqual(fields, null, `${v.id}: builder never sends an invalid or missing suffix`);
      assert.strictEqual(api.bagNameBlock(st), 'suffix', `${v.id}: add to cart waits for a valid pick`);
    }
  } else {
    assert.fail(`${v.id}: unhandled expectation shape`);
  }
}

// Deny-list vectors (server feature, ships OFF): builder composes the toggle-off outputs identically and carries
// the same 400 copy in its strings block.
for (const d of vectors_all.denylist) {
  const st = { on: true, name: d.input.customName, suffix: d.input.suffix };
  const f = api.bagNameBuildFields(st);
  assert.strictEqual(api.composeBagName(f.customName, f.suffix), d.toggleOff.name, `${d.id}: toggle-off name`);
}
assert.ok(src.includes("denylistRejected: 'Please choose a different name.',"), 'deny-list 400 copy matches the signer');
for (const r of vectors_all.signatureRoundTrip) {
  assert.strictEqual(compose(r.customName, r.suffix), r.name, `round-trip name ${r.name}`);
}

// Possessive helper: s/S -> apostrophe only.
assert.strictEqual(api.possessiveName('James'), "James'");
assert.strictEqual(api.possessiveName('Chris S'), "Chris S'");
assert.strictEqual(api.possessiveName('Dave'), "Dave's");
assert.strictEqual(api.possessiveName('Dave2'), "Dave2's");
assert.strictEqual(api.composeBagName('James', 'Pre'), "James' Pre");

// Template: the Content-reference "{Name}'s {Suffix}" form must never produce "James's".
assert.strictEqual(api.fillBagNameTemplate('Your bag will say "{Name}\'s {Suffix}"', 'James', 'Pre'), 'Your bag will say "James\' Pre"');
assert.strictEqual(api.fillBagNameTemplate('Your bag will say "{Name}\'s {Suffix}"', 'Dave', 'Mix'), 'Your bag will say "Dave\'s Mix"');
assert.strictEqual(api.fillBagNameTemplate('{Name}\u2019s {Suffix}', 'Chris', 'Post'), "Chris' Post");

// Cap uses grapheme clusters, not String.length.
const e15 = 'e\u0301'.repeat(15);
assert.strictEqual(e15.length, 30);
assert.strictEqual(api.nameGraphemeCount(e15), 15);
assert.strictEqual(api.nameGraphemeCount(api.displayNameValue(e15)), 15);
assert.strictEqual(api.nameGraphemeCount(api.displayNameValue('e\u0301'.repeat(16))), 15);
assert.strictEqual(api.nameGraphemeCount('Mary-Katherine1'), 15);
assert.strictEqual(api.nameGraphemeCount(api.displayNameValue('Mary-Katherine12')), 15);
// Emoji / ZWJ sequences are stripped, so they cannot hold cap slots.
assert.strictEqual(api.cleanCustomName('Dave\u{1F468}\u200D\u{1F469}'), 'Dave');

// Typing stays possible: trailing apostrophe/space survive in the field, are stripped only in the payload name.
assert.strictEqual(api.displayNameValue("O'"), "O'");
assert.strictEqual(api.displayNameValue('Mary '), 'Mary ');
assert.strictEqual(api.displayNameValue('Mix'), 'Mix');
assert.strictEqual(api.cleanCustomName('Mix'), '');
assert.strictEqual(api.displayNameValue('  -.Sam'), 'Sam');
assert.strictEqual(api.cleanCustomName("O'Brien"), "O'Brien");

// Picker default and gating (Mix counts as a pick).
const base = { on: true, name: 'Dave', suffix: 'Mix' };
assert.deepStrictEqual({ ...api.bagNameBuildFields(base) }, { customName: 'Dave', nameOnBag: true, suffix: 'Mix' });
assert.strictEqual(api.bagNameBlock(base), null);
assert.strictEqual(api.bagNameBlock({ ...base, name: '' }), 'empty');
assert.strictEqual(api.bagNameBlock({ ...base, suffix: null }), 'suffix');
assert.strictEqual(api.bagNameBuildFields({ ...base, on: false }), null, 'unchecked sends nothing');
assert.strictEqual(api.bagNameBlock({ ...base, on: false, name: '' }), null, 'unchecked never blocks');
assert.ok(/const bagName = \{ on:false, name:'', suffix:CUSTOM_NAME_DEFAULT_SUFFIX,/.test(src), 'state starts unchecked with Mix');

// Payload wiring and hygiene.
const payloadFn = src.slice(src.indexOf('function buildSignPayload'), src.indexOf('async function fetchSignedCartUrl'));
assert.ok(payloadFn.includes('...(bagNameBuildFields(bagName) || {})'), 'buildSignPayload spreads named-path fields only');
assert.ok(!/\bcode\s*:|\bprice\s*:|\bweight\s*:|params/.test(payloadFn), 'payload never sends final name/code/price/params');

const uiStart = src.indexOf('/* ---------- customer name on the bag');
const uiEnd = src.indexOf('/* ---------- cart (#5 weight');
const ui = src.slice(uiStart, uiEnd);
assert.ok(!/maxlength/i.test(ui), 'no HTML maxlength attribute');
assert.ok(!/console\.(log|warn|error|info)/.test(ui), 'bag-name code never logs');
assert.ok(!/localStorage|sessionStorage|document\.cookie/.test(ui), 'first name is in memory only');
assert.ok(!/dataLayer|gtag|posthog|\bga\(/i.test(ui), 'no analytics from bag-name code');
assert.ok(!/innerHTML\s*=\s*[^`]*(bagName|\.name)/.test(ui), 'customer text never goes through innerHTML');
assert.ok(!/last_name|customer_email/.test(ui), 'no last_name / email-derived names');
assert.ok(ui.includes('type="text" autocomplete="given-name" enterkeyhint="done" inputmode="text"'), 'field attributes');

// Strings block: placeholders null, Terms v3 body verbatim, flag default off.
assert.ok(ui.includes("disclaimer: 'We reserve the right to review, alter, or reject custom names for whatever reason.',"));
assert.ok(ui.includes("termsLink: '/terms#naming-your-formula',"));
assert.ok(/tooltip: null,/.test(ui) && /tooltipButtonLabel: null,/.test(ui), 'no separate tooltip in MAIN v3');
assert.ok(ui.includes("pickerLabel: 'Pick Pre, Post, or Mix',"), 'picker label (FT3-A)');
assert.ok(ui.includes("charsRemoved: 'Letters, numbers, spaces, and - \\' . only.',"), 'characters-removed line (FT3-A)');
assert.ok(ui.includes("termsLinkText: 'Naming terms',"), 'terms link text (FT3-A)');
assert.ok(ui.includes("disclaimerButtonLabel: 'About custom names',"), 'info icon has an accessible name');
assert.ok(!/PLACEHOLDER/.test(ui), 'no PLACEHOLDER comments left in the strings block');
assert.ok(!/Letters, spaces, and - ' \. only/.test(src), 'stale characters-removed line absent');
assert.ok(!/Custom (Pre|Post|Mix)/.test(ui), 'no stale "Custom Pre/Post/Mix" fallback promise');
assert.ok(!/refund|within \d|business day|we'll email|we will email/i.test(ui), 'AFTER-A: no email/timeline/refund copy');
assert.ok(/window\.TF_NAME_DISCLAIMER === true/.test(ui) && !/TF_NAME_DISCLAIMER\s*=\s*true/.test(ui), 'disclaimer flag defaults off');

// Brace groups (with contents) are stripped before the allowlist; letters inside them do not survive.
assert.strictEqual(api.cleanCustomName('Dave{p-10}'), 'Dave');
assert.strictEqual(api.cleanCustomName('{p-10}'), '');
assert.strictEqual(api.displayNameValue('Dave{p-10}'), 'Dave');

// charsRemoved trigger: only when the field actually removes characters.
for (const raw of ['Dave$', 'Dave\ud83d\udcaa', 'Dave<b>', 'Dave{p-10}', 'Da_ve', '{x}']) assert.strictEqual(api.nameStripsChars(raw), true, raw);
for (const raw of ['Dave', "O'Brien", 'Mary-Katherine', 'J. R.', 'Dave2', '  Dave ', 'Dave\tX', '\u2019Dave\u2019', 'Zo\u00eb', '', 'Jos\u00e9']) assert.strictEqual(api.nameStripsChars(raw), false, JSON.stringify(raw));

console.log(`custom-name.test.js: ok (${vectors.length} shared vectors)`);
