import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMatcher } from '../src/core/terms.js';
import { findRipple, rippleKey } from '../src/core/ripple.js';

const glossary = [
  { id: 'T-NG', type: 'place', name: 'North Gate', aliases: ['the old gate'] },
  { id: 'T-SG', type: 'place', name: 'South Gate', aliases: [] },
  { id: 'T-G', type: 'place', name: 'Gate', aliases: [] },
  { id: 'T-SW', type: 'item', name: 'Sunblade', aliases: ['the sun sword'] },
  { id: 'T-MB', type: 'item', name: 'Moonblade', aliases: [] },
];

const line = (id, chapter, text, extra = {}) => ({ id, chapter, character: 'Mara', actor: 'Asha', text, terms: [], isQuest: false, ...extra });

test('matcher: case/punctuation-insensitive, aliases, longest phrase wins', () => {
  const m = buildMatcher(glossary);
  assert.deepEqual(m.find('Meet me at the NORTH gate!'), ['T-NG']);
  assert.deepEqual(m.find('Past the old gate, then the south-gate.'), ['T-NG', 'T-SG']);
  assert.deepEqual(m.find('Just a gate.'), ['T-G']);
  assert.deepEqual(m.find('Northgate'), [], 'no partial-word matches');
  assert.deepEqual(m.find(''), []);
});

test('north gate → south gate flags same-chapter lines and quests still using the old term', () => {
  const lines = [
    line('L1', '2', 'Meet me at the south gate at dawn.'),
    line('L2', '2', 'The north gate? That is suicide.'),
    line('Q1', '2', 'Reach the North Gate before sunrise', { character: 'Quest', actor: '', isQuest: true }),
    line('L3', '2', 'We hold the bridge.'),
    line('L4', '3', 'We hold the north gate.', {}),
  ];
  const baselines = { L1: 'Meet me at the north gate at dawn.' };
  const { changes, candidates } = findRipple({ lines, glossary, baselineTextOf: (id) => baselines[id] });

  assert.deepEqual(changes, [{
    lineId: 'L1', chapter: '2',
    from: { id: 'T-NG', name: 'North Gate', type: 'place' },
    to: { id: 'T-SG', name: 'South Gate', type: 'place' },
  }]);
  assert.deepEqual(candidates.map((c) => c.lineId), ['L2', 'Q1'], 'other chapter (L4) and unrelated line (L3) excluded');
  assert.equal(candidates[1].isQuest, true);
  assert.equal(candidates[0].key, rippleKey('L2', 'T-NG', 'T-SG'));
  assert.equal(candidates[0].status, 'open');
});

test('alias replaced counts as the same term', () => {
  const lines = [line('L1', '1', 'Through the south gate.'), line('L2', '1', 'The old gate holds.')];
  const { candidates } = findRipple({ lines, glossary, baselineTextOf: (id) => ({ L1: 'Through the old gate.' }[id]) });
  assert.deepEqual(candidates.map((c) => c.lineId), ['L2']);
});

test('replacement pairs only with a term of the same type; else "to" is null', () => {
  const lines = [line('L1', '1', 'Take the Moonblade to the south gate.'), line('L2', '1', 'The Sunblade waits.')];
  const { changes } = findRipple({
    lines, glossary, baselineTextOf: (id) => (id === 'L1' ? 'Take the Sunblade to the south gate.' : undefined),
  });
  assert.deepEqual(changes.map((c) => [c.from.id, c.to?.id]), [['T-SW', 'T-MB']]);

  const removedOnly = findRipple({
    lines: [line('L1', '1', 'Take it.'), line('L2', '1', 'The Sunblade waits.')],
    glossary,
    baselineTextOf: (id) => (id === 'L1' ? 'Take the Sunblade.' : undefined),
  });
  assert.equal(removedOnly.changes[0].to, null);
  assert.equal(removedOnly.candidates[0].key, 'L2|T-SW|-');
});

test('dismissals are remembered; punctuation-only edits create no ripple', () => {
  const lines = [line('L1', '2', 'Meet at the south gate.'), line('L2', '2', 'The north gate.')];
  const key = rippleKey('L2', 'T-NG', 'T-SG');
  const { candidates } = findRipple({
    lines, glossary, baselineTextOf: (id) => (id === 'L1' ? 'Meet at the north gate.' : undefined),
    decisions: { [key]: { status: 'dismissed' } },
  });
  assert.equal(candidates[0].status, 'dismissed');

  const none = findRipple({
    lines: [line('L1', '2', 'Meet at the north gate!'), line('L2', '2', 'The north gate.')],
    glossary, baselineTextOf: (id) => (id === 'L1' ? 'Meet at the north gate.' : undefined),
  });
  assert.deepEqual(none, { changes: [], candidates: [] });
});

test('two edited lines pointing at one candidate produce one entry with both sources', () => {
  const lines = [
    line('L1', '1', 'South gate.'), line('L2', '1', 'The south gate again.'), line('L3', '1', 'North gate forever.'),
  ];
  const base = { L1: 'North gate.', L2: 'The north gate again.' };
  const { candidates } = findRipple({ lines, glossary, baselineTextOf: (id) => base[id] });
  assert.equal(candidates.length, 1);
  assert.deepEqual(candidates[0].sources, ['L1', 'L2']);
});

test('lines with no baseline, or no glossary, produce no ripple', () => {
  const lines = [line('L1', '1', 'South gate.'), line('L2', '1', 'North gate.')];
  assert.deepEqual(findRipple({ lines, glossary, baselineTextOf: () => undefined }).changes, []);
  assert.deepEqual(findRipple({ lines, glossary: [], baselineTextOf: () => 'North gate.' }).candidates, []);
});

test('regression: re-recording only the primary audio keeps the ripple while other assets still hold old text', () => {
  const lines = [
    line('L1', '2', 'Meet me at the south gate at dawn.'),
    line('L2', '2', 'The north gate? That is suicide.'),
  ];
  // audio:en re-recorded from the new text; the French dub still has the old text.
  const assets = { L1: ['Meet me at the south gate at dawn.', 'Meet me at the north gate at dawn.'] };
  const { candidates } = findRipple({ lines, glossary, baselineTextOf: (id) => assets[id] });
  assert.deepEqual(candidates.map((c) => c.lineId), ['L2']);
});

test('confirmed contradictions persist after the edit is fully recorded, until the line is rewritten or the edit reverted', () => {
  const key = rippleKey('L2', 'T-NG', 'T-SG');
  const decisions = { [key]: { status: 'confirmed' } };
  const recorded = (id) => (id === 'L1' ? ['Meet me at the south gate at dawn.'] : undefined);

  const kept = findRipple({
    lines: [line('L1', '2', 'Meet me at the south gate at dawn.'), line('L2', '2', 'The north gate? That is suicide.')],
    glossary, baselineTextOf: recorded, decisions,
  }).candidates;
  assert.equal(kept.length, 1);
  assert.equal(kept[0].status, 'confirmed');
  assert.deepEqual(kept[0].sources, []);
  assert.equal(kept[0].to.id, 'T-SG');

  const rewritten = findRipple({
    lines: [line('L1', '2', 'Meet me at the south gate at dawn.'), line('L2', '2', 'The south gate? That is suicide.')],
    glossary, baselineTextOf: recorded, decisions,
  }).candidates;
  assert.deepEqual(rewritten, [], 'rewritten line no longer uses the old term');

  const reverted = findRipple({
    lines: [line('L1', '2', 'Meet me at the north gate at dawn.'), line('L2', '2', 'The north gate? That is suicide.')],
    glossary, baselineTextOf: (id) => (id === 'L1' ? ['Meet me at the north gate at dawn.'] : undefined), decisions,
  }).candidates;
  assert.deepEqual(reverted, [], 'after a revert the new term is gone, so nothing contradicts');

  const dismissed = findRipple({
    lines: [line('L1', '2', 'Meet me at the south gate at dawn.'), line('L2', '2', 'The north gate? That is suicide.')],
    glossary, baselineTextOf: recorded, decisions: { [key]: { status: 'dismissed' } },
  }).candidates;
  assert.deepEqual(dismissed, []);
});
