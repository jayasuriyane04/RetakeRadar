import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScript } from '../src/core/parser.js';
import { analyzeScript, recordBaselines } from '../src/core/analyze.js';
import { estimateDecision } from '../src/core/cost.js';
import { planTasks, taskDescription, groupLabel, slug } from '../src/core/tasks.js';
import { revertLinesInStorage } from '../src/core/revert.js';
import { SAMPLE_PAGE } from './fixtures.js';

const settings = {
  languages: ['en', 'fr'], primary: 'en', currency: 'USD',
  rates: { en: { sessionFee: 300, perLine: 40, subtitlePerLine: 2 }, fr: { sessionFee: 250, perLine: 35, subtitlePerLine: 3 } },
};
const at = '2026-12-08T00:00:00Z';
const base = recordBaselines({ parsed: parseScript(SAMPLE_PAGE), ...settings, by: 'u', at });
const southGate = SAMPLE_PAGE.replace('Meet me at the north gate at dawn.', 'Meet me at the south gate at dawn.');
const analyse = (html, baselines = base, decisions = {}) => analyzeScript({ parsed: parseScript(html), baselines, ...settings, decisions });

test('keep cost: session fee per voice + rate per line, per language', () => {
  const a = analyse(southGate);
  const d = estimateDecision({ lines: a.lines, candidates: a.ripple.candidates, settings });
  // L-201: audio en + sub en; dub fr + sub fr.
  assert.deepEqual(d.keep.byLanguage.en, {
    voiceLines: 1, textLines: 1, voices: ['Asha Patel'], sessionFees: 300, lineCost: 40, textCost: 2, total: 342,
  });
  assert.equal(d.keep.byLanguage.fr.total, 250 + 35 + 3);
  assert.equal(d.keep.total, 342 + 288);
  assert.equal(d.revert.total, 0, 'nothing made from the new text yet');
  assert.equal(d.estimate, true);
});

test('confirmed contradictions add the whole line to "keep"', () => {
  const open = analyse(southGate);
  const key = open.ripple.candidates.find((c) => c.lineId === 'L-202').key;
  const a = analyse(southGate, base, { [key]: { status: 'confirmed' } });
  const d = estimateDecision({ lines: a.lines, candidates: a.ripple.candidates, settings });
  assert.deepEqual(d.keep.byLanguage.en.voices, ['Asha Patel', 'Tom Reyes']);
  assert.equal(d.keep.byLanguage.en.voiceLines, 2);
  assert.deepEqual(d.keep.lines.sort(), ['L-201', 'L-202']);
});

test('revert cost counts assets already redone from the new text', () => {
  const partial = {
    ...base,
    ...recordBaselines({ parsed: parseScript(southGate), baselines: base, ...settings, lineIds: ['L-201'], assetKeys: ['audio:en'], by: 'u', at }),
  };
  const a = analyse(southGate, partial);
  const d = estimateDecision({ lines: a.lines, candidates: [], settings });
  assert.equal(d.revert.byLanguage.en.voiceLines, 1);
  assert.equal(d.revert.byLanguage.en.total, 340);
  assert.equal(d.keep.byLanguage.en.voiceLines, 0, 'English audio already redone');
});

test('missing rates are reported, not guessed', () => {
  const a = analyse(southGate);
  const d = estimateDecision({ lines: a.lines, candidates: [], settings: { ...settings, rates: {} } });
  assert.equal(d.keep.total, 0);
  assert.deepEqual(d.keep.missingRates, ['en', 'fr']);
});

test('comma edit: no cost, no tasks', () => {
  const a = analyse(SAMPLE_PAGE.replace('Meet me at the north gate at dawn.', 'Meet me, at the north gate at dawn.'));
  const d = estimateDecision({ lines: a.lines, candidates: a.ripple.candidates, settings });
  assert.equal(d.keep.total + d.revert.total, 0);
  assert.deepEqual(planTasks({ lines: a.lines, candidates: a.ripple.candidates, settings, pageId: '1', pageTitle: 'P' }), []);
});

test('tasks: one per actor plus one per language, with old and new text', () => {
  const open = analyse(southGate);
  const key = open.ripple.candidates.find((c) => c.lineId === 'L-202').key;
  const a = analyse(southGate, base, { [key]: { status: 'confirmed' } });
  const tasks = planTasks({ lines: a.lines, candidates: a.ripple.candidates, settings, pageId: '42', pageTitle: 'Ch 2' });
  assert.deepEqual(tasks.map((t) => t.groupKey), ['actor:Asha Patel', 'actor:Tom Reyes', 'lang:en', 'lang:fr']);
  const asha = tasks[0];
  assert.equal(asha.summary, 'Retakes: Asha Patel — Ch 2');
  assert.deepEqual(asha.items.map((i) => [i.lineId, i.oldText, i.newText, i.assetKeys]), [
    ['L-201', 'Meet me at the north gate at dawn.', 'Meet me at the south gate at dawn.', ['audio:en']],
  ]);
  assert.equal(tasks[1].items[0].reason, 'contradiction');
  assert.deepEqual(tasks[3].items.find((i) => i.lineId === 'L-201').assetKeys, ['dub:fr', 'sub:fr']);
  assert.deepEqual(asha.labels, ['retakeradar', 'rr-page-42', groupLabel('actor:Asha Patel')]);

  const again = planTasks({ lines: a.lines, candidates: a.ripple.candidates, settings, pageId: '42', pageTitle: 'Ch 2' });
  assert.equal(again[0].fingerprint, asha.fingerprint, 'stable fingerprint → no needless updates');

  const adf = taskDescription(asha, { pageTitle: 'Ch 2', pageUrl: 'https://x/wiki/p' });
  assert.equal(adf.type, 'doc');
  assert.ok(JSON.stringify(adf).includes('south gate'));
});

test('labels are Jira-safe for any actor name', () => {
  for (const name of ['Asha Patel', 'Zoë O’Brien', '王 芳', '']) {
    assert.match(groupLabel(`actor:${name}`), /^rr-g-[a-z0-9-]+$/);
  }
  assert.notEqual(slug('王 芳'), slug('李 雷'), 'non-Latin names stay distinct');
});

test('revert restores only the chosen Text cells and keeps everything else', () => {
  const { storage, reverted, missing } = revertLinesInStorage(southGate, {
    'L-201': 'Meet me at the north gate at dawn.',
    'L-999': 'gone',
  });
  assert.deepEqual(reverted, ['L-201']);
  assert.deepEqual(missing, ['L-999']);
  const after = analyse(storage);
  assert.equal(after.summary.needsAction, false);
  assert.equal(storage.replace('<td><p>Meet me at the north gate at dawn.</p></td>', ''), SAMPLE_PAGE.replace('<td><p>Meet me at the north gate at dawn.</p></td>', ''));
});

test('revert escapes text and ignores glossary tables', () => {
  const { storage, reverted } = revertLinesInStorage(SAMPLE_PAGE, { 'L-301': 'Hold <the> gate & bridge "now"', 'T-NG': 'x' });
  assert.deepEqual(reverted, ['L-301']);
  assert.ok(storage.includes('<p>Hold &lt;the&gt; gate &amp; bridge &quot;now&quot;</p>'));
  assert.equal(parseScript(storage).lines.find((l) => l.id === 'L-301').text, 'Hold <the> gate & bridge "now"');
});

test('sample game parses cleanly and the north → south gate demo works', async () => {
  const { sampleStorage, SAMPLE_SETTINGS, isoDateIn } = await import('../src/core/sample.js');
  const html = sampleStorage();
  const parsed = parseScript(html);
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.lines.length, 11);
  const s = { ...SAMPLE_SETTINGS };
  const baselines = recordBaselines({ parsed, ...s, by: 'u', at });
  const edited = html.replace('Meet me at the north gate at dawn.', 'Meet me at the south gate at dawn.');
  const a = analyzeScript({ parsed: parseScript(edited), baselines, ...s });
  assert.deepEqual(a.ripple.candidates.map((c) => c.lineId), ['L-202', 'L-203', 'L-204']);
  const d = estimateDecision({ lines: a.lines, candidates: a.ripple.candidates, settings: s });
  assert.ok(d.keep.total > 0);
  assert.deepEqual(d.keep.missingRates, []);
  assert.equal(isoDateIn(3, new Date('2026-12-30T10:00:00Z')), '2027-01-02');
});
