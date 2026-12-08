// Deterministic change classification between the text an asset was made from
// (its baseline) and the current script text. No LLM involved.
//
//   none    — only whitespace, capitalisation or commas differ
//   review  — words are identical but other punctuation differs
//             (?, !, ellipses — and any other non-comma punctuation)
//   retake  — words or numbers were added, removed or replaced
//   new     — there is no baseline (nothing recorded yet)
//   removed — the line no longer exists in the script

export const CHANGE = Object.freeze({
  NONE: 'none',
  REVIEW: 'review',
  RETAKE: 'retake',
  NEW: 'new',
  REMOVED: 'removed',
});

export const SEVERITY = { none: 0, review: 1, new: 2, removed: 2, retake: 3 };

const WORD_RE = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;

/** Typographic normalisation that never changes meaning. */
export function canonical(text) {
  return (text || '')
    .normalize('NFC')
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/\.\s*\.\s*\./g, '…')
    .replace(/\s+/g, ' ')
    .trim();
}

export function words(text) {
  return (canonical(text).toLowerCase().match(WORD_RE) || []);
}

/** The text with whitespace, case and commas removed (the "none" equivalence). */
function skeleton(text) {
  return canonical(text).toLowerCase().replace(/[\s,]/g, '');
}

function countOf(text, re) {
  return (text.match(re) || []).length;
}

function punctuationReasons(oldText, newText) {
  const a = canonical(oldText);
  const b = canonical(newText);
  const reasons = [];
  if (countOf(a, /\?/g) !== countOf(b, /\?/g)) reasons.push('question-mark');
  if (countOf(a, /!/g) !== countOf(b, /!/g)) reasons.push('exclamation');
  if (countOf(a, /…/g) !== countOf(b, /…/g)) reasons.push('ellipsis');
  if (reasons.length === 0) reasons.push('punctuation');
  return reasons;
}

function cosmeticReasons(oldText, newText) {
  // Only called when skeletons match, so any remaining difference is case, commas or spacing.
  const reasons = [];
  const a = canonical(oldText);
  const b = canonical(newText);
  const noCommaOrSpace = (s) => s.replace(/[\s,]/g, '');
  if (noCommaOrSpace(a) !== noCommaOrSpace(b)) reasons.push('capitalisation');
  if (countOf(a, /,/g) !== countOf(b, /,/g)) reasons.push('comma');
  if (reasons.length === 0) reasons.push(a === b ? 'typography' : 'whitespace');
  return reasons;
}

/**
 * Classify the change from `baseline` to `current`.
 * @param {string|null|undefined} baseline text the asset was made from
 * @param {string|null|undefined} current current script text (null = line removed)
 * @returns {{ kind: string, reasons: string[] }}
 */
export function classify(baseline, current) {
  const hasBase = typeof baseline === 'string';
  const hasCurrent = typeof current === 'string';
  if (!hasBase && !hasCurrent) return { kind: CHANGE.NONE, reasons: [] };
  if (!hasBase) return { kind: CHANGE.NEW, reasons: ['no-baseline'] };
  if (!hasCurrent) return { kind: CHANGE.REMOVED, reasons: ['line-removed'] };

  if (baseline === current) return { kind: CHANGE.NONE, reasons: [] };

  const wa = words(baseline);
  const wb = words(current);
  if (wa.length !== wb.length || wa.some((w, i) => w !== wb[i])) {
    const numbers = (list) => list.filter((w) => /^\p{N}+$/u.test(w)).join(' ');
    return {
      kind: CHANGE.RETAKE,
      reasons: numbers(wa) !== numbers(wb) ? ['words', 'numbers'] : ['words'],
    };
  }

  if (skeleton(baseline) === skeleton(current)) {
    return { kind: CHANGE.NONE, reasons: cosmeticReasons(baseline, current) };
  }
  return { kind: CHANGE.REVIEW, reasons: punctuationReasons(baseline, current) };
}

/** Most severe kind in a list (retake > new/removed > review > none). */
export function worst(kinds) {
  return kinds.reduce((acc, k) => (SEVERITY[k] > SEVERITY[acc] ? k : acc), CHANGE.NONE);
}
