// Parse a Confluence script page (storage format) into lines and a glossary.
// Pure and deterministic: no network, no storage, no LLM.
import { findTables, tableRows } from './html.js';

export const MAX_LINES = 5000;
export const QUEST_CHARACTER = 'quest';
export const TERM_TYPES = ['place', 'character', 'item'];

const LINE_COLUMNS = {
  id: ['line id', 'lineid', 'id'],
  chapter: ['chapter', 'ch'],
  character: ['character', 'speaker'],
  actor: ['actor', 'voice actor', 'va'],
  text: ['text', 'line', 'dialogue'],
  terms: ['terms', 'term ids', 'glossary terms'],
};
const LINE_REQUIRED = ['id', 'chapter', 'character', 'text'];

const GLOSSARY_COLUMNS = {
  id: ['term id', 'termid'],
  type: ['type', 'type (place, character, item)', 'kind'],
  name: ['name', 'term'],
  aliases: ['aliases', 'alias', 'also known as'],
};
const GLOSSARY_REQUIRED = ['id', 'type', 'name'];

function normHeader(text) {
  return text.toLowerCase().replace(/\s+/g, ' ').replace(/[:*]/g, '').trim();
}

/** Map column keys to cell indexes; returns null if required columns are missing. */
/** Column indexes of a Lines table header, or null if it isn't one. */
export function detectLinesColumns(headerCells) {
  return mapColumns(headerCells, LINE_COLUMNS, LINE_REQUIRED);
}

function mapColumns(headerCells, spec, required) {
  const names = headerCells.map((c) => normHeader(c.text));
  const map = {};
  for (const [key, aliases] of Object.entries(spec)) {
    let idx = names.findIndex((n) => aliases.includes(n));
    // Tolerate headers like "Type (place, character, item)".
    if (idx < 0) idx = names.findIndex((n) => aliases.some((a) => n.startsWith(`${a} (`)));
    if (idx >= 0) map[key] = idx;
  }
  return required.every((k) => map[k] !== undefined) ? map : null;
}

export function normalizeChapter(raw) {
  const text = (raw || '').trim();
  const m = /^(?:chapter|ch\.?)?\s*(\d+)$/i.exec(text);
  return m ? String(Number(m[1])) : text;
}

export function normalizeId(raw) {
  return (raw || '').trim().replace(/\s+/g, '-');
}

function splitIds(raw) {
  return (raw || '')
    .split(/[,;\s]+/)
    .map((s) => normalizeId(s))
    .filter(Boolean);
}

function splitAliases(raw) {
  return (raw || '')
    .split(/[;,|]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function cellAt(row, idx) {
  if (idx === undefined) return '';
  return row[idx] ? row[idx].text : '';
}

/**
 * @param {string} storageHtml Confluence storage-format body
 * @returns {{
 *   lines: Array<{id,chapter,character,actor,text,terms:string[],isQuest:boolean,row:number}>,
 *   glossary: Array<{id,type,name,aliases:string[]}>,
 *   issues: Array<{level:'error'|'warning', code:string, message:string, ref?:string}>,
 *   found: {linesTables:number, glossaryTables:number}
 * }}
 */
export function parseScript(storageHtml) {
  const issues = [];
  const lines = [];
  const glossary = [];
  const lineIds = new Set();
  const termIds = new Set();
  const found = { linesTables: 0, glossaryTables: 0 };
  let truncated = false;

  if (typeof storageHtml !== 'string' || storageHtml.trim() === '') {
    issues.push({ level: 'error', code: 'empty-page', message: 'The page body is empty.' });
    return { lines, glossary, issues, found };
  }

  for (const table of findTables(storageHtml)) {
    const rows = tableRows(table).filter((r) => r.length > 0);
    if (rows.length === 0) continue;
    const header = rows[0];

    const lineMap = mapColumns(header, LINE_COLUMNS, LINE_REQUIRED);
    const glossMap = lineMap ? null : mapColumns(header, GLOSSARY_COLUMNS, GLOSSARY_REQUIRED);
    if (!lineMap && !glossMap) continue;

    if (header.some((c) => c.colspan > 1) || rows.slice(1).some((r) => r.some((c) => c.colspan > 1))) {
      issues.push({ level: 'warning', code: 'merged-cells', message: 'A script table has merged cells; columns may be misaligned.' });
    }

    rows.slice(1).forEach((row, i) => {
      const rowNo = i + 2; // 1-based incl. header
      if (row.every((c) => c.text === '')) return; // blank spacer row
      if (row.length < header.length) {
        issues.push({ level: 'warning', code: 'short-row', message: `Row ${rowNo} has ${row.length} of ${header.length} cells.`, ref: `row-${rowNo}` });
      }

      if (lineMap) {
        if (lines.length >= MAX_LINES) {
          if (!truncated) {
            truncated = true;
            issues.push({ level: 'error', code: 'too-many-lines', message: `Only the first ${MAX_LINES} lines are analysed.` });
          }
          return;
        }
        const id = normalizeId(cellAt(row, lineMap.id));
        if (!id) {
          issues.push({ level: 'warning', code: 'missing-line-id', message: `Row ${rowNo} has no Line ID and was skipped.`, ref: `row-${rowNo}` });
          return;
        }
        if (lineIds.has(id)) {
          issues.push({ level: 'error', code: 'duplicate-line-id', message: `Line ID ${id} appears more than once; only the first row is used.`, ref: id });
          return;
        }
        lineIds.add(id);
        const character = cellAt(row, lineMap.character);
        const isQuest = character.trim().toLowerCase() === QUEST_CHARACTER;
        let actor = cellAt(row, lineMap.actor);
        if (isQuest && actor) {
          issues.push({ level: 'warning', code: 'quest-with-actor', message: `Quest objective ${id} has an actor; the actor is ignored.`, ref: id });
          actor = '';
        }
        const text = cellAt(row, lineMap.text);
        if (!text) {
          issues.push({ level: 'warning', code: 'empty-text', message: `Line ${id} has no text.`, ref: id });
        }
        if (!isQuest && !actor) {
          issues.push({ level: 'warning', code: 'missing-actor', message: `Line ${id} has no actor, so no audio is tracked for it.`, ref: id });
        }
        lines.push({
          id,
          chapter: normalizeChapter(cellAt(row, lineMap.chapter)),
          character: character.trim(),
          actor: actor.trim(),
          text,
          terms: splitIds(cellAt(row, lineMap.terms)),
          isQuest,
          row: rowNo,
        });
      } else {
        const id = normalizeId(cellAt(row, glossMap.id));
        const name = cellAt(row, glossMap.name);
        if (!id || !name) {
          issues.push({ level: 'warning', code: 'bad-term-row', message: `Glossary row ${rowNo} needs a Term ID and a Name; skipped.`, ref: `row-${rowNo}` });
          return;
        }
        if (termIds.has(id)) {
          issues.push({ level: 'error', code: 'duplicate-term-id', message: `Term ID ${id} appears more than once; only the first row is used.`, ref: id });
          return;
        }
        termIds.add(id);
        let type = cellAt(row, glossMap.type).trim().toLowerCase();
        if (!TERM_TYPES.includes(type)) {
          issues.push({ level: 'warning', code: 'unknown-term-type', message: `Term ${id} has type "${type || '(blank)'}"; expected place, character or item.`, ref: id });
          type = type || 'unknown';
        }
        glossary.push({ id, type, name: name.trim(), aliases: splitAliases(cellAt(row, glossMap.aliases)) });
      }
    });

    if (lineMap) found.linesTables += 1;
    else found.glossaryTables += 1;
  }

  if (found.linesTables === 0) {
    issues.push({ level: 'error', code: 'no-lines-table', message: 'No Lines table found. Expected columns: Line ID | Chapter | Character | Actor | Text | Terms.' });
  }
  if (found.glossaryTables === 0) {
    issues.push({ level: 'warning', code: 'no-glossary-table', message: 'No Glossary table found, so story ripple is off. Expected columns: Term ID | Type | Name | Aliases.' });
  }

  for (const line of lines) {
    for (const termId of line.terms) {
      if (!termIds.has(termId)) {
        issues.push({ level: 'warning', code: 'unknown-term', message: `Line ${line.id} lists term ${termId}, which is not in the glossary.`, ref: line.id });
      }
    }
  }

  return { lines, glossary, issues, found };
}
