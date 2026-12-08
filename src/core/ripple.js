// Story ripple: when a glossary term in a line is replaced, find other lines and
// quest objectives in the same chapter that still use the old term. These are
// *possible* contradictions for a writer to confirm or dismiss. Script text is
// never changed by the app.
import { buildMatcher } from './terms.js';
import { classify, CHANGE } from './classify.js';

export const RIPPLE_STATUS = Object.freeze({ OPEN: 'open', CONFIRMED: 'confirmed', DISMISSED: 'dismissed' });

export function rippleKey(candidateLineId, fromTermId, toTermId) {
  return `${candidateLineId}|${fromTermId}|${toTermId || '-'}`;
}

/**
 * @param {object} args
 * @param {Array} args.lines parsed current lines
 * @param {Array} args.glossary parsed glossary
 * @param {(lineId:string)=>string|undefined} args.baselineTextOf reference baseline per line
 * @param {Record<string,{status:string}>} [args.decisions] remembered confirm/dismiss decisions
 */
export function findRipple({ lines, glossary, baselineTextOf, decisions = {} }) {
  const matcher = buildMatcher(glossary);
  const termInfo = (id) => {
    const t = id && matcher.term(id);
    return t ? { id: t.id, name: t.name, type: t.type } : null;
  };

  // 1. Term replacements in edited lines.
  const changes = [];
  for (const line of lines) {
    const before = baselineTextOf(line.id);
    if (typeof before !== 'string') continue;
    if (classify(before, line.text).kind !== CHANGE.RETAKE) continue;
    const oldTerms = matcher.find(before);
    const newTerms = matcher.find(line.text);
    const removed = oldTerms.filter((t) => !newTerms.includes(t));
    const added = newTerms.filter((t) => !oldTerms.includes(t));
    for (const fromId of removed) {
      const from = termInfo(fromId);
      const toId = added.find((a) => matcher.term(a).type === from.type) || null;
      changes.push({ lineId: line.id, chapter: line.chapter, from, to: termInfo(toId) });
    }
  }

  // 2. Same-chapter lines still using the old term.
  const candidates = new Map();
  for (const change of changes) {
    for (const line of lines) {
      if (line.id === change.lineId || line.chapter !== change.chapter) continue;
      if (!matcher.find(line.text).includes(change.from.id)) continue;
      const key = rippleKey(line.id, change.from.id, change.to?.id);
      const existing = candidates.get(key);
      if (existing) {
        if (!existing.sources.includes(change.lineId)) existing.sources.push(change.lineId);
        continue;
      }
      candidates.set(key, {
        key,
        lineId: line.id,
        chapter: line.chapter,
        character: line.character,
        actor: line.actor,
        isQuest: line.isQuest,
        text: line.text,
        from: change.from,
        to: change.to,
        sources: [change.lineId],
        status: decisions[key]?.status || RIPPLE_STATUS.OPEN,
      });
    }
  }

  return { changes, candidates: [...candidates.values()] };
}
