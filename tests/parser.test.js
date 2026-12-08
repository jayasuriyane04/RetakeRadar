import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScript, normalizeChapter, MAX_LINES } from '../src/core/parser.js';
import { cellText, findTables, tableRows } from '../src/core/html.js';
import { SAMPLE_PAGE, linesTable, glossaryTable } from './fixtures.js';

const codes = (issues) => issues.map((i) => i.code);

test('parses lines and glossary from a realistic storage-format page', () => {
  const { lines, glossary, issues, found } = parseScript(SAMPLE_PAGE);
  assert.deepEqual(found, { linesTables: 1, glossaryTables: 1 });
  assert.equal(lines.length, 4);
  assert.deepEqual(lines[0], {
    id: 'L-201', chapter: '2', character: 'Mara', actor: 'Asha Patel',
    text: 'Meet me at the north gate at dawn.', terms: ['T-NG'], isQuest: false, row: 2,
  });
  assert.equal(lines[1].chapter, '2', '"Chapter 2" normalises to "2"');
  assert.equal(lines[1].actor, 'Tom Reyes', '&nbsp; becomes a space');
  assert.equal(lines[1].text, 'The north gate? That’s suicide…', 'entities decoded');
  assert.equal(lines[2].isQuest, true);
  assert.equal(lines[3].text, 'We hold the north gate & the bridge.');
  assert.deepEqual(glossary[0], { id: 'T-NG', type: 'place', name: 'North Gate', aliases: ['north gate', 'the old gate'] });
  assert.equal(glossary[1].type, 'place', 'type is case-insensitive');
  assert.deepEqual(issues, []);
});

test('columns can be in any order and extra columns are ignored', () => {
  const html = linesTable(
    [['Hello there', 'L1', 'Ann', '1', 'Notes', 'Kim']],
    ['Text', 'Line ID', 'Character', 'Chapter', 'Director notes', 'Actor'],
  );
  const { lines } = parseScript(html);
  assert.equal(lines[0].id, 'L1');
  assert.equal(lines[0].text, 'Hello there');
  assert.equal(lines[0].actor, 'Kim');
  assert.deepEqual(lines[0].terms, []);
});

test('duplicate line IDs keep the first row and report an error', () => {
  const html = linesTable([
    ['L1', '1', 'Ann', 'Kim', 'First', ''],
    ['L1', '1', 'Ann', 'Kim', 'Second', ''],
  ]);
  const { lines, issues } = parseScript(html);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, 'First');
  assert.ok(codes(issues).includes('duplicate-line-id'));
});

test('duplicate term IDs keep the first and report an error', () => {
  const html = linesTable([]) + glossaryTable([
    ['T1', 'place', 'Keep', ''],
    ['T1', 'item', 'Sword', ''],
  ]);
  const { glossary, issues } = parseScript(html);
  assert.equal(glossary.length, 1);
  assert.equal(glossary[0].name, 'Keep');
  assert.ok(codes(issues).includes('duplicate-term-id'));
});

test('unknown terms, missing IDs, missing actors and quest actors are reported', () => {
  const html = linesTable([
    ['L1', '1', 'Ann', 'Kim', 'Hi', 'T9'],
    ['', '1', 'Ann', 'Kim', 'No id', ''],
    ['L2', '1', 'Ann', '', 'No actor', ''],
    ['L3', '1', 'QUEST', 'Kim', 'Find it', ''],
  ]) + glossaryTable([['T1', 'place', 'Keep', '']]);
  const { lines, issues } = parseScript(html);
  assert.deepEqual(lines.map((l) => l.id), ['L1', 'L2', 'L3']);
  assert.equal(lines[2].isQuest, true);
  assert.equal(lines[2].actor, '', 'quest actor ignored');
  assert.ok(codes(issues).includes('unknown-term'));
  assert.ok(codes(issues).includes('missing-line-id'));
  assert.ok(codes(issues).includes('missing-actor'));
  assert.ok(codes(issues).includes('quest-with-actor'));
});

test('malformed pages: empty body, no tables, unrelated tables, short rows', () => {
  assert.deepEqual(codes(parseScript('').issues), ['empty-page']);
  assert.deepEqual(codes(parseScript(null).issues), ['empty-page']);
  assert.deepEqual(codes(parseScript('<p>just prose</p>').issues), ['no-lines-table', 'no-glossary-table']);

  const unrelated = '<table><tr><th>Name</th><th>Role</th></tr><tr><td>Kim</td><td>Lead</td></tr></table>';
  assert.ok(codes(parseScript(unrelated).issues).includes('no-lines-table'));

  const shortRow = '<table><tr><th>Line ID</th><th>Chapter</th><th>Character</th><th>Text</th></tr>'
    + '<tr><td>L1</td><td>1</td></tr></table>';
  const parsed = parseScript(shortRow);
  assert.equal(parsed.lines.length, 1);
  assert.equal(parsed.lines[0].text, '');
  assert.ok(codes(parsed.issues).includes('short-row'));
  assert.ok(codes(parsed.issues).includes('empty-text'));
});

test('lines split across several tables are merged; blank rows ignored', () => {
  const html = linesTable([['L1', '1', 'Ann', 'Kim', 'One', '']])
    + '<p>break</p>'
    + linesTable([['', '', '', '', '', ''], ['L2', '2', 'Bo', 'Lee', 'Two', '']]);
  const { lines, found, issues } = parseScript(html);
  assert.equal(found.linesTables, 2);
  assert.deepEqual(lines.map((l) => l.id), ['L1', 'L2']);
  assert.ok(!codes(issues).includes('missing-line-id'));
});

test('large pages are capped with an error, not a crash', () => {
  const rows = Array.from({ length: MAX_LINES + 10 }, (_, i) => [`L${i}`, '1', 'Ann', 'Kim', `Line ${i}`, '']);
  const { lines, issues } = parseScript(linesTable(rows));
  assert.equal(lines.length, MAX_LINES);
  assert.equal(codes(issues).filter((c) => c === 'too-many-lines').length, 1);
});

test('html helpers: nested tables, self-closing cells, CDATA, numeric entities', () => {
  const html = '<table><tr><td>a<table><tr><td>inner</td></tr></table></td><td/></tr></table><table><tr><td>b</td></tr></table>';
  const tables = findTables(html);
  assert.equal(tables.length, 2);
  const rows = tableRows(tables[0]);
  assert.equal(rows.length, 1, 'nested rows not leaked');
  assert.equal(rows[0].length, 2);
  assert.equal(rows[0][1].text, '');
  assert.equal(cellText('<p>x&#233;&#x2026;</p><p>y</p><![CDATA[z]]>'), 'xé… y z');
  assert.equal(cellText('a &unknown; b'), 'a &unknown; b');
});

test('normalizeChapter', () => {
  assert.equal(normalizeChapter('Chapter 02'), '2');
  assert.equal(normalizeChapter('ch. 3'), '3');
  assert.equal(normalizeChapter(' 4 '), '4');
  assert.equal(normalizeChapter('Prologue'), 'Prologue');
});
