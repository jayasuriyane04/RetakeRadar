// "Load sample game": a fictional game (Emberfall) to try RetakeRadar on a fresh site.
import { escapeXml } from './html.js';

export const SAMPLE_TITLE = 'Emberfall — Script (RetakeRadar sample)';

export const SAMPLE_LINES = [
  ['L-101', '1', 'Mara', 'Asha Patel', 'The village burned while we slept.', ''],
  ['L-102', '1', 'Bren', 'Tom Reyes', 'Then we ride for Emberhold, tonight.', 'T-EH'],
  ['L-103', '1', 'Quest', '', 'Escape the burning village', ''],
  ['L-201', '2', 'Mara', 'Asha Patel', 'Meet me at the north gate at dawn.', 'T-NG'],
  ['L-202', '2', 'Bren', 'Tom Reyes', "The north gate? That's suicide...", 'T-NG'],
  ['L-203', '2', 'Quest', '', 'Reach the North Gate before sunrise', 'T-NG'],
  ['L-204', '2', 'Captain Hale', 'Rui Costa', 'Nobody passes the old gate without the Sunblade.', 'T-NG, T-SB'],
  ['L-205', '2', 'Mara', 'Asha Patel', 'Then we bring the Sunblade, and we bring it loud.', 'T-SB'],
  ['L-206', '2', 'Bren', 'Tom Reyes', 'Fine. But I am not carrying it.', ''],
  ['L-301', '3', 'Bren', 'Tom Reyes', 'We held the north gate for three days.', 'T-NG'],
  ['L-302', '3', 'Captain Hale', 'Rui Costa', 'Emberhold remembers its debts.', 'T-EH'],
];

export const SAMPLE_GLOSSARY = [
  ['T-NG', 'place', 'North Gate', 'the old gate'],
  ['T-SG', 'place', 'South Gate', ''],
  ['T-EH', 'place', 'Emberhold', 'the hold'],
  ['T-SB', 'item', 'Sunblade', 'the sun sword'],
  ['T-MA', 'character', 'Mara', ''],
];

export const SAMPLE_SETTINGS = {
  primary: 'en',
  languages: ['en', 'fr', 'de'],
  currency: 'USD',
  // Illustrative demo rates only; replace with your studio's own rates in Settings.
  rates: {
    en: { sessionFee: 350, perLine: 45, subtitlePerLine: 4 },
    fr: { sessionFee: 280, perLine: 38, subtitlePerLine: 6 },
    de: { sessionFee: 300, perLine: 40, subtitlePerLine: 6 },
  },
};

/** Jira issues linked by label, with due dates relative to today. */
export const SAMPLE_ISSUES = [
  { summary: 'Book chapter 2 VO session (Asha Patel, Tom Reyes, Rui Costa)', labels: ['chapter-2', 'vo'], dueInDays: 3 },
  { summary: 'French subtitles: north gate scene', labels: ['line-L-201', 'loc-fr'], dueInDays: -2, done: true },
  { summary: 'German dub pickups for chapter 2', labels: ['chapter-2', 'loc-de'], dueInDays: 6 },
  { summary: 'Quest log copy: "Reach the North Gate"', labels: ['line-L-203', 'quest'], dueInDays: 1 },
  { summary: 'Level art: North Gate signage', labels: ['term-T-NG', 'art'], dueInDays: 12 },
  { summary: 'Item icon: Sunblade', labels: ['term-T-SB', 'art'] },
];

const row = (cells, tag = 'td') => `<tr>${cells.map((c) => `<${tag}><p>${escapeXml(c)}</p></${tag}>`).join('')}</tr>`;

export function sampleStorage() {
  return [
    '<p>Fictional sample script created by RetakeRadar. Edit any line in the Lines table, publish, and open RetakeRadar to see what it breaks.</p>',
    '<h2>Lines</h2>',
    `<table><tbody>${row(['Line ID', 'Chapter', 'Character', 'Actor', 'Text', 'Terms'], 'th')}${SAMPLE_LINES.map((r) => row(r)).join('')}</tbody></table>`,
    '<h2>Glossary</h2>',
    `<table><tbody>${row(['Term ID', 'Type', 'Name', 'Aliases'], 'th')}${SAMPLE_GLOSSARY.map((r) => row(r)).join('')}</tbody></table>`,
  ].join('');
}

export function isoDateIn(days, today = new Date()) {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days));
  return d.toISOString().slice(0, 10);
}
