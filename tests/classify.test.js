import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, worst, CHANGE } from '../src/core/classify.js';
import { wordDiff } from '../src/core/diff.js';

const kind = (a, b) => classify(a, b).kind;

test('none: whitespace, capitalisation and commas only', () => {
  assert.equal(kind('Meet me at the gate.', 'Meet me at the gate.'), CHANGE.NONE);
  assert.equal(kind('Meet me  at the gate.', ' Meet me at the gate. '), CHANGE.NONE);
  assert.equal(kind('Meet me at the gate.', 'meet me at the Gate.'), CHANGE.NONE);
  assert.equal(kind('Well, meet me at the gate.', 'Well meet me, at the gate.'), CHANGE.NONE);
  assert.equal(kind('It’s “late”.', "It's \"late\"."), CHANGE.NONE, 'curly vs straight quotes');
  assert.deepEqual(classify('Hi, Kim.', 'Hi Kim.').reasons, ['comma']);
  assert.deepEqual(classify('hi kim.', 'Hi Kim.').reasons, ['capitalisation']);
});

test('review: ?, ! or ellipses changed, words identical', () => {
  assert.equal(kind('You came.', 'You came?'), CHANGE.REVIEW);
  assert.equal(kind('You came.', 'You came!'), CHANGE.REVIEW);
  assert.equal(kind('You came.', 'You came...'), CHANGE.REVIEW);
  assert.deepEqual(classify('You came.', 'You came?').reasons, ['question-mark']);
  assert.deepEqual(classify('Wait.', 'Wait…').reasons, ['ellipsis']);
  assert.equal(kind('Wait...', 'Wait…'), CHANGE.NONE, 'three dots equal the ellipsis character');
  assert.equal(kind('Wait. . .', 'Wait…'), CHANGE.NONE);
});

test('retake: words or numbers added, removed or replaced', () => {
  assert.equal(kind('Meet me at the north gate.', 'Meet me at the south gate.'), CHANGE.RETAKE);
  assert.equal(kind('Meet me at the gate.', 'Meet me at the gate tonight.'), CHANGE.RETAKE);
  assert.equal(kind('Meet me at the old gate.', 'Meet me at the gate.'), CHANGE.RETAKE);
  assert.deepEqual(classify('Bring 3 swords.', 'Bring 4 swords.').reasons, ['words', 'numbers']);
  assert.equal(kind('Bring three swords.', 'Bring 3 swords.'), CHANGE.RETAKE);
  assert.equal(kind('I can’t go.', 'I cant go.'), CHANGE.RETAKE, 'contraction changed is a word change');
  assert.equal(kind('Go, now!', 'Now, go!'), CHANGE.RETAKE, 'reordered words');
});

test('new and removed', () => {
  assert.equal(kind(undefined, 'Hello'), CHANGE.NEW);
  assert.equal(kind(null, 'Hello'), CHANGE.NEW);
  assert.equal(kind('Hello', null), CHANGE.REMOVED);
  assert.equal(kind(null, null), CHANGE.NONE);
});

test('unicode text is handled (dubs and subtitles)', () => {
  assert.equal(kind('Rendez-vous à la porte nord.', 'Rendez-vous à la porte sud.'), CHANGE.RETAKE);
  assert.equal(kind('¿Vienes?', '¿Vienes!'), CHANGE.REVIEW);
  assert.equal(kind('北門で会おう。', '南門で会おう。'), CHANGE.RETAKE);
});

test('worst picks the most severe kind', () => {
  assert.equal(worst(['none', 'review', 'none']), 'review');
  assert.equal(worst(['review', 'retake', 'new']), 'retake');
  assert.equal(worst([]), 'none');
});

test('wordDiff shows word-level changes', () => {
  assert.deepEqual(wordDiff('Meet me at the north gate.', 'Meet me at the south gate.'), [
    { type: 'same', text: 'Meet me at the ' },
    { type: 'del', text: 'north' },
    { type: 'add', text: 'south' },
    { type: 'same', text: ' gate.' },
  ]);
  assert.deepEqual(wordDiff('', 'New line'), [{ type: 'add', text: 'New line' }]);
  assert.deepEqual(wordDiff('Old', ''), [{ type: 'del', text: 'Old' }]);
  const joined = (ops, t) => ops.filter((o) => o.type !== t).map((o) => o.text).join('');
  const ops = wordDiff('a b c d', 'a x c d e');
  assert.equal(joined(ops, 'add'), 'a b c d', 'dropping additions rebuilds old text');
  assert.equal(joined(ops, 'del'), 'a x c d e', 'dropping deletions rebuilds new text');
});

test('wordDiff degrades gracefully on huge inputs', () => {
  const big = 'word '.repeat(1000);
  const ops = wordDiff(big, `${big}extra`);
  assert.equal(ops.length, 2);
  assert.equal(ops[0].type, 'del');
});
