import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeScript, recordBaselines, assetKeysFor } from '../src/core/analyze.js';
import { parseScript } from '../src/core/parser.js';
import { SAMPLE_PAGE } from './fixtures.js';

const LANGS = ['en', 'fr'];
const opts = { languages: LANGS, primary: 'en' };
const recordAll = (parsed) => recordBaselines({ parsed, ...opts, by: 'tester', at: '2026-12-08T00:00:00Z' });
const edit = (html, from, to) => {
  assert.ok(html.includes(from), `fixture contains "${from}"`);
  return html.replace(from, to);
};

test('asset keys per line type', () => {
  assert.deepEqual(assetKeysFor({ actor: 'A', isQuest: false }, LANGS, 'en'), ['audio:en', 'sub:en', 'dub:fr', 'sub:fr']);
  assert.deepEqual(assetKeysFor({ actor: '', isQuest: false }, LANGS, 'en'), ['sub:en', 'sub:fr']);
  assert.deepEqual(assetKeysFor({ actor: '', isQuest: true }, LANGS, 'en'), ['quest:en', 'quest:fr']);
});

test('freshly recorded page has nothing to do', () => {
  const parsed = parseScript(SAMPLE_PAGE);
  const result = analyzeScript({ parsed, baselines: recordAll(parsed), ...opts });
  assert.equal(result.summary.lines.none, 4);
  assert.equal(result.summary.needsAction, false);
  assert.ok(result.lines.every((l) => l.diff === null));
});

test('north gate → south gate: stale assets per language and possible contradictions', () => {
  const baselines = recordAll(parseScript(SAMPLE_PAGE));
  const edited = edit(SAMPLE_PAGE, 'Meet me at the north gate at dawn.', 'Meet me at the south gate at dawn.');
  const result = analyzeScript({ parsed: parseScript(edited), baselines, ...opts });

  const l201 = result.lines.find((l) => l.id === 'L-201');
  assert.equal(l201.status, 'retake');
  assert.deepEqual(l201.assets.map((a) => [a.key, a.kind]), [
    ['audio:en', 'retake'], ['sub:en', 'retake'], ['dub:fr', 'retake'], ['sub:fr', 'retake'],
  ]);
  assert.ok(l201.diff.some((d) => d.type === 'del' && d.text === 'north'));
  assert.equal(result.summary.byLanguage.fr.retake, 2);
  assert.equal(result.summary.lines.retake, 1);

  // L-202 (chapter 2 dialogue) and L-203 (chapter 2 quest) still say North Gate; L-301 is chapter 3.
  assert.deepEqual(result.ripple.candidates.map((c) => c.lineId), ['L-202', 'L-203']);
  assert.equal(result.summary.ripple.open, 2);
  assert.equal(result.summary.needsAction, true);
});

test('comma-only edit creates nothing', () => {
  const baselines = recordAll(parseScript(SAMPLE_PAGE));
  const edited = edit(SAMPLE_PAGE, 'Meet me at the north gate at dawn.', 'Meet me, at the north gate, at dawn.');
  const result = analyzeScript({ parsed: parseScript(edited), baselines, ...opts });
  assert.equal(result.summary.needsAction, false);
  assert.equal(result.summary.assets.retake + result.summary.assets.review, 0);
  assert.deepEqual(result.ripple.candidates, []);
});

test('question mark edit is review, not retake', () => {
  const baselines = recordAll(parseScript(SAMPLE_PAGE));
  const edited = edit(SAMPLE_PAGE, 'at dawn.', 'at dawn?');
  const result = analyzeScript({ parsed: parseScript(edited), baselines, ...opts });
  assert.equal(result.lines.find((l) => l.id === 'L-201').status, 'review');
  assert.equal(result.summary.assets.review, 4);
});

test('new and removed lines', () => {
  const parsed = parseScript(SAMPLE_PAGE);
  const baselines = recordAll(parsed);
  delete baselines['L-301'];
  baselines['L-999'] = { lineId: 'L-999', chapter: '2', character: 'Old', actor: 'X', assets: { 'audio:en': { text: 'Cut line.' } } };
  const result = analyzeScript({ parsed, baselines, ...opts });
  assert.equal(result.lines.find((l) => l.id === 'L-301').status, 'new');
  const removed = result.lines.find((l) => l.id === 'L-999');
  assert.equal(removed.status, 'removed');
  assert.equal(removed.text, null);
  assert.equal(result.summary.lines.removed, 1);
});

test('adding a language marks only that language as new', () => {
  const parsed = parseScript(SAMPLE_PAGE);
  const baselines = recordAll(parsed);
  const result = analyzeScript({ parsed, baselines, languages: ['en', 'fr', 'de'], primary: 'en' });
  assert.equal(result.summary.byLanguage.de.new > 0, true);
  assert.equal(result.summary.byLanguage.fr.new, 0);
});

test('mark as recorded updates only the chosen lines and assets', () => {
  const parsed = parseScript(SAMPLE_PAGE);
  const baselines = recordAll(parsed);
  const editedParsed = parseScript(edit(SAMPLE_PAGE, 'north gate at dawn', 'south gate at dawn'));
  const update = recordBaselines({
    parsed: editedParsed, baselines, ...opts, lineIds: ['L-201'], assetKeys: ['audio:en'], by: 'u', at: 't',
  });
  assert.deepEqual(Object.keys(update), ['L-201']);
  const merged = { ...baselines, ...update };
  const result = analyzeScript({ parsed: editedParsed, baselines: merged, ...opts });
  const l201 = result.lines.find((l) => l.id === 'L-201');
  assert.deepEqual(l201.assets.map((a) => [a.key, a.kind]), [
    ['audio:en', 'none'], ['sub:en', 'retake'], ['dub:fr', 'retake'], ['sub:fr', 'retake'],
  ]);
});
