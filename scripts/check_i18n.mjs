import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EN_PATH = path.join(ROOT, 'src', 'i18n', 'en.ts');
const RU_PATH = path.join(ROOT, 'src', 'i18n', 'ru.ts');
const SRC_DIR = path.join(ROOT, 'src');

async function loadDictionaries() {
  const [{ EN }, { RU }] = await Promise.all([
    import(pathToFileURL(EN_PATH).href),
    import(pathToFileURL(RU_PATH).href),
  ]);
  return { en: EN, ru: RU };
}

function extractPlaceholders(entry) {
  const texts = typeof entry === 'string' ? [entry] : Object.values(entry);
  const set = new Set();
  for (const text of texts) {
    for (const m of text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)) set.add(m[1]);
  }
  return [...set].sort();
}

function collectSourceFiles(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(ent.name) && ent.name !== 'en.ts' && ent.name !== 'ru.ts' && ent.name !== 'i18n.ts') {
      out.push(full);
    }
  }
  return out;
}

function resolvePlural(locale, entry, count, params) {
  if (typeof entry === 'string') return entry;
  if (count === 1 && entry.exactOne !== undefined) {
    return entry.exactOne.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => String(params[k] ?? count));
  }
  const pr = new Intl.PluralRules(locale);
  const cat = pr.select(count);
  const tpl = entry[cat] ?? entry.other;
  return tpl.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => String(params[k] ?? count));
}

function checkDictionaries(en, ru) {
  const errors = [];
  const enKeys = Object.keys(en);
  const ruKeys = Object.keys(ru);
  const enSet = new Set(enKeys);
  const ruSet = new Set(ruKeys);

  for (const k of enKeys) {
    if (!ruSet.has(k)) errors.push(`Missing in ru.ts: ${k}`);
  }
  for (const k of ruKeys) {
    if (!enSet.has(k)) errors.push(`Extra key in ru.ts: ${k}`);
  }
  for (const k of enKeys) {
    if (!ruSet.has(k)) continue;
    const ev = en[k];
    const rv = ru[k];
    if (typeof ev !== typeof rv) {
      errors.push(`Type mismatch for ${k}`);
      continue;
    }
    if (typeof ev === 'string') {
      if (!ev.trim() || !rv.trim()) errors.push(`Empty value for ${k}`);
    } else {
      if (!rv.one || !rv.few || !rv.many || !rv.other) {
        errors.push(`Russian plural missing forms (one/few/many/other) for ${k}`);
      }
    }
    const ep = extractPlaceholders(ev).join(',');
    const rp = extractPlaceholders(rv).join(',');
    if (ep !== rp) errors.push(`Placeholder mismatch for ${k}: en=[${ep}] ru=[${rp}]`);
  }
  return { errors, enKeys, enSet };
}

function checkUsage(enSet) {
  const files = collectSourceFiles(SRC_DIR);
  const used = new Set();
  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    for (const m of content.matchAll(/['"]([a-zA-Z]+\.[a-zA-Z0-9_]+)['"]/g)) {
      if (enSet.has(m[1])) used.add(m[1]);
    }
  }
  const unused = [...enSet].filter((k) => !used.has(k));
  return { usedCount: used.size, unused };
}

function checkPlurals(en, ru) {
  const failures = [];
  const expect = (actual, expected, label) => {
    if (actual !== expected) failures.push(`${label}: got "${actual}", expected "${expected}"`);
  };
  expect(resolvePlural('en', en['count.tabs'], 1, { count: 1 }), '1 tab', 'en 1 tab');
  expect(resolvePlural('en', en['count.tabs'], 5, { count: 5 }), '5 tabs', 'en 5 tabs');
  expect(resolvePlural('ru', ru['count.tabs'], 1, { count: 1 }), '1 вкладка', 'ru 1 tab');
  expect(resolvePlural('ru', ru['count.tabs'], 2, { count: 2 }), '2 вкладки', 'ru 2 tabs');
  expect(resolvePlural('ru', ru['count.tabs'], 5, { count: 5 }), '5 вкладок', 'ru 5 tabs');
  expect(resolvePlural('ru', ru['count.tabs'], 21, { count: 21 }), '21 вкладка', 'ru 21 tabs');
  expect(resolvePlural('ru', ru['count.tabs'], 22, { count: 22 }), '22 вкладки', 'ru 22 tabs');
  expect(resolvePlural('ru', ru['count.tabs'], 25, { count: 25 }), '25 вкладок', 'ru 25 tabs');
  for (const [k, rv] of Object.entries(ru)) {
    if (typeof rv === 'string') continue;
    const out21 = resolvePlural('ru', rv, 21, { count: 21, profile: 'P', group: 'G', source: 'S' });
    if (!out21.includes('21')) {
      failures.push(`ru plural 21 missing "21" for ${k}: "${out21}"`);
    }
  }
  return failures;
}

const { en, ru } = await loadDictionaries();
const { errors, enKeys, enSet } = checkDictionaries(en, ru);
const { usedCount, unused } = checkUsage(enSet);
const pluralErrors = checkPlurals(en, ru);

if (unused.length) errors.push(`Unused keys (${unused.length}): ${unused.join(', ')}`);
errors.push(...pluralErrors);

if (errors.length) {
  console.error('I18N CHECK FAILED:\n' + errors.map((e) => ` - ${e}`).join('\n'));
  process.exit(1);
}
console.log(`I18N_CHECK_OK: ${enKeys.length} keys verified in en/ru (${usedCount} referenced in src, 0 missing, 0 unused, plurals OK).`);
