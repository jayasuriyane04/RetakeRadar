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
 * @param {(lineId:string)=>string|string[]|undefined} args.baselineTextOf recorded text(s) per line:
 *   every distinct asset baseline, so an edit still counts while any asset is behind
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
  const seenChange = new Set();
  for (const line of lines) {
    const raw = baselineTextOf(line.id);
    const befores = [...new Set((Array.isArray(raw) ? raw : [raw]).filter((t) => typeof t === 'string'))];
    const newTerms = matcher.find(line.text);
    for (const before of befores) {
      if (classify(before, line.text).kind !== CHANGE.RETAKE) continue;
      const oldTerms = matcher.find(before);
      const removed = oldTerms.filter((t) => !newTerms.includes(t));
      const added = newTerms.filter((t) => !oldTerms.includes(t));
      for (const fromId of removed) {
        const from = termInfo(fromId);
        const toId = added.find((a) => matcher.term(a).type === from.type) || null;
        const id = `${line.id}|${fromId}|${toId || '-'}`;
        if (seenChange.has(id)) continue;
        seenChange.add(id);
        changes.push({ lineId: line.id, chapter: line.chapter, from, to: termInfo(toId) });
      }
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

  // 3. A confirmed contradiction stays until its line is rewritten (or dismissed),
  //    even after the edit that caused it has been fully re-recorded, as long as
  //    the replacement term is still used elsewhere in the chapter (a revert clears it).
  for (const [key, decision] of Object.entries(decisions)) {
    if (decision?.status !== RIPPLE_STATUS.CONFIRMED || candidates.has(key)) continue;
    const [lineId, fromId, toId] = key.split('|');
    const line = lines.find((l) => l.id === lineId);
    const from = termInfo(fromId);
    const to = termInfo(toId === '-' ? null : toId);
    if (!line || !from || !to || !matcher.find(line.text).includes(fromId)) continue;
    const toStillUsed = lines.some((l) => l.id !== lineId && l.chapter === line.chapter && matcher.find(l.text).includes(to.id));
    if (!toStillUsed) continue;
    candidates.set(key, {
      key,
      lineId,
      chapter: line.chapter,
      character: line.character,
      actor: line.actor,
      isQuest: line.isQuest,
      text: line.text,
      from,
      to,
      sources: [],
      status: RIPPLE_STATUS.CONFIRMED,
    });
  }

  return { changes, candidates: [...candidates.values()] };
}
