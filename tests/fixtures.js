// Confluence storage-format snippets shaped like what the v2 pages API returns.

const row = (cells, tag = 'td') =>
  `<tr>${cells.map((c) => `<${tag}><p>${c}</p></${tag}>`).join('')}</tr>`;

export function linesTable(rows, header = ['Line ID', 'Chapter', 'Character', 'Actor', 'Text', 'Terms']) {
  return `<table data-table-width="760" data-layout="default"><colgroup><col style="width: 80px;" /></colgroup><tbody>${row(header, 'th')}${rows.map((r) => row(r)).join('')}</tbody></table>`;
}

export function glossaryTable(rows, header = ['Term ID', 'Type', 'Name', 'Aliases']) {
  return `<table><tbody>${row(header, 'th')}${rows.map((r) => row(r)).join('')}</tbody></table>`;
}

export const SAMPLE_PAGE = [
  '<h2>Chapter 2 — The Siege</h2>',
  '<ac:structured-macro ac:name="info"><ac:rich-text-body><p>Script for recording.</p></ac:rich-text-body></ac:structured-macro>',
  linesTable([
    ['L-201', '2', 'Mara', 'Asha Patel', 'Meet me at the north gate at dawn.', 'T-NG'],
    ['L-202', 'Chapter 2', 'Bren', 'Tom&nbsp;Reyes', 'The north gate? That&rsquo;s suicide&hellip;', 'T-NG'],
    ['L-203', '2', 'Quest', '', 'Reach the North Gate before sunrise', 'T-NG'],
    ['L-301', '3', 'Mara', 'Asha Patel', 'We hold the north gate &amp; the bridge.', 'T-NG'],
  ]),
  '<h2>Glossary</h2>',
  glossaryTable([
    ['T-NG', 'place', 'North Gate', 'north gate; the old gate'],
    ['T-SG', 'Place', 'South Gate', ''],
  ]),
].join('\n');
