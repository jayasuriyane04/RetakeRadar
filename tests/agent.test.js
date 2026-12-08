import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScript } from '../src/core/parser.js';
import { analyzeScript, recordBaselines } from '../src/core/analyze.js';
import { chapterReadiness, changeImpact, recordingPlan } from '../src/core/agent.js';
import { sampleStorage, SAMPLE_SETTINGS } from '../src/core/sample.js';

const settings = { ...SAMPLE_SETTINGS };
const at = '2026-12-08T00:00:00Z';
const original = sampleStorage();
const base = recordBaselines({ parsed: parseScript(original), languages: settings.languages, primary: settings.primary, by: 'u', at });
const southGate = original.replace('Meet me at the north gate at dawn.', 'Meet me at the south gate at dawn.');

function analysis(html, decisions = {}, baselines = base) {
  const r = analyzeScript({ parsed: parseScript(html), baselines, languages: settings.languages, primary: settings.primary, decisions });
  return { pageId: '42', title: 'Emberfall', analyzedAt: at, version: 2, ...r };
}

test('readiness: untouched script is ready', () => {
  const r = chapterReadiness({ analysis: analysis(original), settings, chapter: '2' });
  assert.equal(r.found, true);
  assert.equal(r.ready, true);
  assert.deepEqual(r.blockers, []);
});

test('readiness: the north → south gate edit blocks chapter 2 but not chapter 1', () => {
  const a = analysis(southGate);
  const ch2 = chapterReadiness({ analysis: a, settings, chapter: 'Chapter 2' });
  assert.equal(ch2.chapter, '2');
  assert.equal(ch2.ready, false);
  assert.deepEqual(ch2.staleLines.items.map((l) => l.lineId), ['L-201']);
  assert.deepEqual(ch2.contradictions.open.map((c) => c.lineId), ['L-202', 'L-203', 'L-204']);
  assert.match(ch2.blockers.join('; '), /1 line\(s\) with stale/);
  assert.match(ch2.blockers.join('; '), /3 possible contradiction/);
  assert.equal(chapterReadiness({ analysis: a, settings, chapter: '1' }).ready, true);
});

test('readiness: unknown chapter lists the real ones; dismissed contradictions do not block', () => {
  const a = analysis(southGate);
  const missing = chapterReadiness({ analysis: a, settings, chapter: '9' });
  assert.equal(missing.found, false);
  assert.ok(missing.chapters.includes('2'));

  const dismissAll = Object.fromEntries(a.ripple.candidates.map((c) => [c.key, { status: 'dismissed' }]));
  const r = chapterReadiness({ analysis: analysis(southGate, dismissAll), settings, chapter: '2' });
  assert.deepEqual(r.contradictions.open, []);
  assert.deepEqual(r.blockers.length, 1, 'only the stale line remains');
});

test('readiness: overdue linked Jira work is a blocker; tasks show their Jira status', () => {
  const a = analysis(southGate);
  const r = chapterReadiness({
    analysis: a, settings, chapter: '2',
    linked: [{ key: 'EO-1', summary: 'VO session', status: 'To Do', warning: 'overdue', matchedLabels: ['chapter-2'] },
      { key: 'EO-2', summary: 'Other chapter', status: 'To Do', warning: 'overdue', matchedLabels: ['chapter-3'] }],
    tasks: [{ groupKey: 'actor:Asha Patel', issueKey: 'EO-9', status: 'In Progress', statusCategory: 'indeterminate' }],
  });
  assert.deepEqual(r.linkedJiraWork.map((i) => i.key), ['EO-1']);
  assert.ok(r.blockers.some((b) => /overdue/.test(b)));
  const asha = r.retakeTasks.find((t) => /Asha Patel/.test(t.summary));
  assert.equal(asha.issueKey, 'EO-9');
  assert.equal(asha.status, 'In Progress');
});

test('impact: matches the dashboard numbers for the sample edit', () => {
  const r = changeImpact({ analysis: analysis(southGate), settings });
  assert.equal(r.found, true);
  assert.deepEqual(r.changes.items.map((c) => [c.lineId, c.change]), [['L-201', 'retake']]);
  assert.equal(r.changes.items[0].oldText, 'Meet me at the north gate at dawn.');
  assert.equal(r.keepTheEdit.total, 1069, 'same as the dashboard: 399 + 324 + 346');
  assert.equal(r.revertTheEdit.total, 0);
  assert.equal(r.unreviewedContradictions, 3);
  assert.match(r.estimateNote, /estimate/i);
});

test('impact: confirmed contradictions raise the keep cost; unknown line is explained', () => {
  const a = analysis(southGate);
  const confirm = Object.fromEntries(a.ripple.candidates
    .filter((c) => c.lineId !== 'L-204')
    .map((c) => [c.key, { status: 'confirmed' }]));
  const r = changeImpact({ analysis: analysis(southGate, confirm), settings, lineId: 'l-201' });
  assert.equal(r.keepTheEdit.total, 2154, 'same as the dashboard after confirming L-202 and L-203');
  const none = changeImpact({ analysis: a, settings, lineId: 'L-999' });
  assert.equal(none.found, false);
  assert.deepEqual(none.changedLines, ['L-201']);
});

test('sessions: one per actor plus one per language, filterable, priced like the dashboard', () => {
  const a = analysis(southGate);
  const all = recordingPlan({ analysis: a, settings });
  assert.deepEqual(all.sessions.map((s) => s.session), [
    'Voice session: Asha Patel', 'German dubs, subtitles and text', 'English subtitles and text', 'French dubs, subtitles and text',
  ]);
  const asha = all.sessions[0];
  assert.equal(asha.lines.items[0].record, 'Meet me at the south gate at dawn.');
  assert.equal(asha.estimate, 350 + 45, 'session fee + one line');
  const total = all.sessions.reduce((n, s) => n + s.estimate, 0);
  assert.equal(total, 1069, 'sessions add up to the keep cost');

  assert.deepEqual(recordingPlan({ analysis: a, settings, actor: 'asha' }).sessions.map((s) => s.session), ['Voice session: Asha Patel']);
  assert.deepEqual(recordingPlan({ analysis: a, settings, language: 'French' }).sessions.map((s) => s.session), ['French dubs, subtitles and text']);
  const nobody = recordingPlan({ analysis: a, settings, actor: 'Nobody' });
  assert.deepEqual(nobody.sessions, []);
  assert.match(nobody.message, /Nothing to record for actor "Nobody"/);
});

test('sessions: confirmed contradictions appear as rewrites, not text to record', () => {
  const a = analysis(southGate);
  const key = a.ripple.candidates.find((c) => c.lineId === 'L-202').key;
  const r = recordingPlan({ analysis: analysis(southGate, { [key]: { status: 'confirmed' } }), settings, actor: 'Tom' });
  assert.equal(r.sessions.length, 1);
  assert.equal(r.sessions[0].lines.items[0].record, null);
  assert.match(r.sessions[0].lines.items[0].note, /Still says "North Gate"/);
  assert.ok(r.rewritesPending);
});
