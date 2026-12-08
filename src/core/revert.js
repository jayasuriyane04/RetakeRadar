// Restore chosen lines' Text cells in Confluence storage format. Used only when a
// user explicitly chooses "Revert"; everything else on the page is left byte-for-byte.
import { cellText, escapeXml, findTableSpans } from './html.js';
import { detectLinesColumns, normalizeId } from './parser.js';

const ROW_RE = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
const CELL_RE = /<(th|td)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1\s*>)/gi;

function cellsWithPositions(rowInner, rowInnerStart) {
  const cells = [];
  CELL_RE.lastIndex = 0;
  let m;
  while ((m = CELL_RE.exec(rowInner)) !== null) {
    cells.push({
      tag: m[1],
      attrs: m[2].replace(/\s*\/$/, ''),
      text: cellText(m[3] || ''),
      start: rowInnerStart + m.index,
      end: rowInnerStart + m.index + m[0].length,
    });
  }
  return cells;
}

/**
 * @param {string} storage page body (storage format)
 * @param {Record<string,string>} textByLineId line ID → text to restore
 * @returns {{ storage: string, reverted: string[], missing: string[] }}
 */
export function revertLinesInStorage(storage, textByLineId) {
  const wanted = new Map(Object.entries(textByLineId));
  const edits = [];
  const reverted = new Set();

  for (const span of findTableSpans(storage)) {
    const table = storage.slice(span.start, span.end);
    if (/<table\b/i.test(table.slice(1))) continue; // nested tables: leave alone
    const rows = [];
    ROW_RE.lastIndex = 0;
    let rm;
    while ((rm = ROW_RE.exec(table)) !== null) {
      const innerStart = span.start + rm.index + rm[0].indexOf('>') + 1;
      rows.push(cellsWithPositions(rm[1], innerStart));
    }
    const nonEmpty = rows.filter((r) => r.length);
    if (!nonEmpty.length) continue;
    const cols = detectLinesColumns(nonEmpty[0]);
    if (!cols) continue;
    for (const cells of nonEmpty.slice(1)) {
      const id = normalizeId(cells[cols.id]?.text);
      if (!id || !wanted.has(id) || reverted.has(id)) continue;
      const target = cells[cols.text];
      if (!target) continue;
      edits.push({
        start: target.start,
        end: target.end,
        html: `<${target.tag}${target.attrs}><p>${escapeXml(wanted.get(id))}</p></${target.tag}>`,
      });
      reverted.add(id);
    }
  }

  let out = storage;
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.html + out.slice(e.end);
  }
  return {
    storage: out,
    reverted: [...reverted],
    missing: [...wanted.keys()].filter((id) => !reverted.has(id)),
  };
}
