import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packBaselines, unpackBaselines } from '../src/core/pack.js';
import { parseScript } from '../src/core/parser.js';
import { recordBaselines } from '../src/core/analyze.js';
import { sampleStorage, SAMPLE_SETTINGS } from '../src/core/sample.js';

const settings = { languages: SAMPLE_SETTINGS.languages, primary: SAMPLE_SETTINGS.primary };

test('pack/unpack round-trips the sample baselines exactly', () => {
  const records = recordBaselines({ parsed: parseScript(sampleStorage()), ...settings, by: 'acc-1', at: '2026-12-08T00:00:00Z' });
  const chunks = packBaselines(records);
  assert.equal(chunks.length, 1);
  assert.deepEqual(unpackBaselines(chunks), records);
});

test('mixed recordings (different text and stamps per asset) survive the round trip', () => {
  const records = {
    'L-1': { lineId: 'L-1', chapter: '1', character: 'Mara', actor: 'Asha', isQuest: false, assets: {
      'audio:en': { text: 'New text', by: 'a', at: 't2' },
      'dub:fr': { text: 'Old text', by: 'b', at: 't1' },
      'sub:fr': { text: 'Old text', by: 'b', at: 't1' },
    } },
    'Q-1': { lineId: 'Q-1', chapter: '1', character: 'Quest', actor: '', isQuest: true, assets: { 'quest:en': { text: 'Go | there', by: 'a', at: 't2' } } },
  };
  assert.deepEqual(unpackBaselines(packBaselines(records)), records);
});

test('large scripts split into chunks under the size limit, far smaller than per-line JSON', () => {
  const records = {};
  for (let i = 0; i < 3000; i++) {
    const text = `Line ${i}: a reasonably long line of dialogue for a realistic size estimate.`;
    const assets = {};
    for (const key of ['audio:en', 'sub:en', 'dub:fr', 'sub:fr', 'dub:de', 'sub:de']) assets[key] = { text, by: 'acc-1', at: '2026-12-08T00:00:00Z' };
    records[`L-${i}`] = { lineId: `L-${i}`, chapter: String(i % 20), character: `C${i % 9}`, actor: `A${i % 9}`, isQuest: false, assets };
  }
  const max = 60_000;
  const chunks = packBaselines(records, max);
  assert.ok(chunks.length > 1);
  for (const c of chunks) assert.ok(JSON.stringify(c).length <= max, `chunk ${JSON.stringify(c).length} > ${max}`);
  assert.deepEqual(unpackBaselines(chunks), records);
  const packed = chunks.reduce((n, c) => n + JSON.stringify(c).length, 0);
  assert.ok(packed < JSON.stringify(records).length / 3, 'packing removes repeated text and stamps');
});

test('unknown versions are ignored rather than misread', () => {
  assert.deepEqual(unpackBaselines([{ v: 99, t: [], m: [], l: [['x']] }, null]), {});
});

test('a reader mid-save still gets the last complete write', async () => {
  const { newestCompleteWrite } = await import('../src/services/store.js');
  const old = [{ key: 'a:0', value: { w: 1, c: 2 } }, { key: 'a:1', value: { w: 1, c: 2 } }];
  const partNew = [{ key: 'b:0', value: { w: 2, c: 3 } }];
  assert.deepEqual(newestCompleteWrite([...old, ...partNew]), old);
  const fullNew = [...partNew, { key: 'b:1', value: { w: 2, c: 3 } }, { key: 'b:2', value: { w: 2, c: 3 } }];
  assert.deepEqual(newestCompleteWrite([...old, ...fullNew]), fullNew);
  assert.equal(newestCompleteWrite([]), null);
});
