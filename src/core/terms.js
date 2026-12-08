// Glossary term matching on word sequences (case- and punctuation-insensitive).
// Longest phrase wins, so "North Gate" beats a shorter alias like "Gate".
import { words } from './classify.js';

/**
 * @param {Array<{id:string,type:string,name:string,aliases:string[]}>} glossary
 */
export function buildMatcher(glossary) {
  const phrases = [];
  for (const term of glossary || []) {
    for (const phrase of [term.name, ...(term.aliases || [])]) {
      const w = words(phrase);
      if (w.length) phrases.push({ termId: term.id, words: w });
    }
  }
  // Longest first; ties broken by term order for determinism.
  phrases.sort((a, b) => b.words.length - a.words.length);
  const byId = new Map((glossary || []).map((t) => [t.id, t]));

  /** @returns {string[]} term IDs found in text, in order of first appearance, unique */
  function find(text) {
    const w = words(text);
    const found = [];
    let i = 0;
    while (i < w.length) {
      const hit = phrases.find((p) => p.words.every((pw, k) => w[i + k] === pw));
      if (hit) {
        if (!found.includes(hit.termId)) found.push(hit.termId);
        i += hit.words.length;
      } else {
        i += 1;
      }
    }
    return found;
  }

  return { find, term: (id) => byId.get(id) };
}
