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
const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, 'custom-name-vectors.json'), 'utf8')).vectors;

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
    ';this.api={cleanCustomName,displayNameValue,filterNameInput,possessiveName,composeBagName,fillBagNameTemplate,bagNameBuildFields,bagNameBlock,nameGraphemeCount,capNameGraphemes};',
  ctx
);
const api = ctx.api;

const compose = (name, suffix) => api.composeBagName(api.cleanCustomName(name), suffix);

for (const v of vectors) {
  const st = { on: v.nameOnBag === true, name: v.customName, suffix: v.suffix };
  const fields = api.bagNameBuildFields(st);
  const e = v.expect;
  if (e.fallback) {
    assert.strictEqual(fields, null, `${v.id}: fallback sends no name fields`);
  } else if (e.status === 200) {
    assert.ok(fields, `${v.id}: named path`);
    assert.strictEqual(compose(fields.customName, fields.suffix), e.name, `${v.id}: composed name`);
    assert.strictEqual(fields.nameOnBag, true);
    assert.ok(api.nameGraphemeCount(fields.customName) <= 15, `${v.id}: sent name part within cap`);
  } else if (e.clientCapped !== undefined) {
    const cleaned = api.cleanCustomName(v.customName);
    assert.strictEqual(cleaned, e.clientCapped.normalize('NFC'), `${v.id}: builder truncates display, never sends > 15`);
    assert.ok(api.nameGraphemeCount(cleaned) <= 15);
    assert.ok(api.nameGraphemeCount(api.displayNameValue(v.customName)) <= 15, `${v.id}: field never shows > 15`);
  } else if (e.clientBlocked) {
    assert.strictEqual(fields, null, `${v.id}: builder never sends a free-typed or case-variant suffix`);
    assert.strictEqual(api.bagNameBlock(st), 'suffix', `${v.id}: add to cart waits for a valid pick`);
  } else {
    assert.fail(`${v.id}: unhandled vector shape`);
  }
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
assert.ok(/tooltip: null,/.test(ui) && /charsRemoved: null,/.test(ui), 'stale tooltip / characters-removed copy not shipped');
assert.ok(!/Letters, spaces, and - ' \. only/.test(src), 'stale characters-removed line absent');
assert.ok(!/Custom (Pre|Post|Mix)/.test(ui), 'no stale "Custom Pre/Post/Mix" fallback promise');
assert.ok(!/refund|within \d|business day|we'll email|we will email/i.test(ui), 'AFTER-A: no email/timeline/refund copy');
assert.ok(/window\.TF_NAME_DISCLAIMER === true/.test(ui) && !/TF_NAME_DISCLAIMER\s*=\s*true/.test(ui), 'disclaimer flag defaults off');

console.log(`custom-name.test.js: ok (${vectors.length} shared vectors)`);
