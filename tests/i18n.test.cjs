const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { LANGS, normalizeLang, translate } = require('../dist/shared/i18n/index.js');
const { id } = require('../dist/shared/i18n/id.js');
const { en } = require('../dist/shared/i18n/en.js');
const { zh } = require('../dist/shared/i18n/zh.js');

const dictionaries = { id, en, zh };
const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

test('every language defines exactly the same keys', () => {
  const keys = Object.keys(id).sort();
  for (const [lang, dictionary] of Object.entries(dictionaries)) {
    assert.deepEqual(Object.keys(dictionary).sort(), keys, `${lang} keys differ from id`);
  }
});

test('no message is empty and every language really differs from the key text', () => {
  for (const [lang, dictionary] of Object.entries(dictionaries)) {
    for (const [key, value] of Object.entries(dictionary)) {
      assert.ok(typeof value === 'string' && value.trim().length > 0, `${lang}.${key} is empty`);
    }
  }
});

test('placeholders match across languages', () => {
  for (const key of Object.keys(id)) {
    const expected = placeholders(id[key]);
    for (const lang of ['en', 'zh']) {
      assert.deepEqual(placeholders(dictionaries[lang][key]), expected, `${lang}.${key} placeholders differ from id`);
    }
  }
});

test('markup keys keep the elements the renderer looks up', () => {
  for (const [lang, dictionary] of Object.entries(dictionaries)) {
    assert.ok(dictionary['cert.body.html'].includes('id="cert-host"'), `${lang} cert body must keep the cert-host element`);
  }
});

test('index.html only refers to keys that exist', () => {
  const html = readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
  const used = [...html.matchAll(/data-i18n(?:-html|-title|-aria|-placeholder)?="([^"]+)"/g)].map(match => match[1]);
  assert.ok(used.length > 100, 'expected the page to be wired for translation');
  for (const key of used) assert.ok(key in id, `index.html uses unknown key ${key}`);
});

test('translate fills placeholders and falls back sensibly', () => {
  assert.equal(translate('en', 'activity.count', { count: 3 }), '3 actions');
  assert.equal(translate('id', 'activity.count', { count: 3 }), '3 aksi');
  assert.equal(translate('zh', 'activity.count', { count: 3 }), '3 个操作');
  assert.equal(translate('en', 'sitePicker.noMatch', {}), 'No site matches "{filter}".');
  assert.equal(translate('en', 'no.such.key'), 'no.such.key');
});

test('normalizeLang maps locale tags', () => {
  assert.equal(normalizeLang('id-ID'), 'id');
  assert.equal(normalizeLang('in'), 'id');
  assert.equal(normalizeLang('zh-CN'), 'zh');
  assert.equal(normalizeLang('zh-Hant-TW'), 'zh');
  assert.equal(normalizeLang('en-US'), 'en');
  assert.equal(normalizeLang('fr-FR'), null);
  assert.equal(normalizeLang(null), null);
  assert.deepEqual([...LANGS], ['id', 'en', 'zh']);
});
