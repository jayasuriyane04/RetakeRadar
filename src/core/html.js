// Minimal, dependency-free helpers for Confluence storage-format (XHTML) tables.
// Deliberately tolerant: Confluence emits nested <p>, <span>, <ac:*> macros,
// <colgroup>, attributes, and entities inside cells.

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', iexcl: '¡', iquest: '¿',
  eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', aacute: 'á', acirc: 'â',
  ccedil: 'ç', ntilde: 'ñ', ouml: 'ö', uuml: 'ü', auml: 'ä', szlig: 'ß',
  oacute: 'ó', uacute: 'ú', iacute: 'í', ocirc: 'ô', icirc: 'î', ucirc: 'û',
  euml: 'ë', iuml: 'ï', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•',
};

export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (match, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      try {
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      } catch {
        return match;
      }
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named === undefined ? match : named;
  });
}

/** Turn the inner HTML of a cell into plain text with single spaces. */
export function cellText(html) {
  const withBreaks = html
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6])>/gi, ' ');
  const stripped = withBreaks.replace(/<[^>]*>/g, '');
  return decodeEntities(stripped).replace(/\s+/g, ' ').trim();
}

/**
 * Find top-level <table> blocks. Handles nested tables by depth counting:
 * a nested table stays inside its parent's HTML and is ignored as a script table.
 */
export function findTableSpans(html) {
  const spans = [];
  const re = /<(\/?)table\b[^>]*>/gi;
  let depth = 0;
  let start = -1;
  let match;
  while ((match = re.exec(html)) !== null) {
    if (match[1] === '') {
      if (depth === 0) start = match.index;
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        spans.push({ start, end: re.lastIndex });
        start = -1;
      }
    }
  }
  return spans;
}

export function findTables(html) {
  return findTableSpans(html).map(({ start, end }) => html.slice(start, end));
}

export function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Rows of a table as arrays of { text, header, colspan }. Ignores nested tables' rows. */
export function tableRows(tableHtml) {
  // Drop nested tables so their rows don't leak into ours.
  const inner = tableHtml.replace(/^<table\b[^>]*>/i, '').replace(/<\/table>\s*$/i, '');
  const flat = findTables(inner).reduce((acc, nested) => acc.replace(nested, ' '), inner);
  const rows = [];
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;
  while ((rowMatch = rowRe.exec(flat)) !== null) {
    const cells = [];
    // Matches <td ...>...</td> and self-closing empty cells <td/>.
    const cellRe = /<(th|td)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1\s*>)/gi;
    let cellMatch;
    while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) {
      const colspanMatch = /colspan\s*=\s*["']?(\d+)/i.exec(cellMatch[2]);
      cells.push({
        text: cellText(cellMatch[3] || ''),
        header: cellMatch[1].toLowerCase() === 'th',
        colspan: colspanMatch ? Number(colspanMatch[1]) : 1,
      });
    }
    rows.push(cells);
  }
  return rows;
}
