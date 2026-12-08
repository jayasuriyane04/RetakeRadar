// Page analysis: compare every tracked asset's baseline with the current script,
// and run story ripple. Pure function of its inputs (deterministic, testable).
import { classify, worst, CHANGE } from './classify.js';
import { wordDiff } from './diff.js';
import { findRipple, RIPPLE_STATUS } from './ripple.js';

export const ASSET_TYPES = Object.freeze({
  audio: 'English audio',
  dub: 'Dub',
  sub: 'Subtitle',
  quest: 'Quest text',
});

/** Which assets a line has, given project languages. */
export function assetKeysFor(line, languages, primary) {
  if (line.isQuest) return languages.map((l) => `quest:${l}`);
  const keys = [];
  if (line.actor) keys.push(`audio:${primary}`);
  for (const lang of languages) {
    if (line.actor && lang !== primary) keys.push(`dub:${lang}`);
    keys.push(`sub:${lang}`);
  }
  return keys;
}

export function splitAssetKey(key) {
  const i = key.indexOf(':');
  return { type: key.slice(0, i), lang: key.slice(i + 1) };
}

/** The baseline used for the line's diff: primary audio/quest/subtitle first. */
export function referenceBaseline(record, primary) {
  if (!record || !record.assets) return undefined;
  for (const key of [`audio:${primary}`, `quest:${primary}`, `sub:${primary}`]) {
    if (record.assets[key]) return record.assets[key].text;
  }
  const first = Object.values(record.assets)[0];
  return first ? first.text : undefined;
}

function emptyCounts() {
  return { none: 0, review: 0, retake: 0, new: 0, removed: 0 };
}

/**
 * @param {object} args
 * @param {{lines:Array, glossary:Array, issues:Array}} args.parsed output of parseScript
 * @param {Record<string,{assets:Record<string,{text:string}>}>} args.baselines by line ID
 * @param {string[]} args.languages e.g. ['en','fr','de']
 * @param {string} args.primary e.g. 'en'
 * @param {Record<string,{status:string}>} [args.decisions] ripple decisions
 */
export function analyzeScript({ parsed, baselines = {}, languages, primary, decisions = {} }) {
  const langs = languages.includes(primary) ? languages : [primary, ...languages];
  const assetCounts = emptyCounts();
  const lineCounts = emptyCounts();
  const byLanguage = Object.fromEntries(langs.map((l) => [l, emptyCounts()]));
  const out = [];
  const seen = new Set();

  const count = (asset) => {
    assetCounts[asset.kind] += 1;
    if (byLanguage[asset.lang]) byLanguage[asset.lang][asset.kind] += 1;
  };

  for (const line of parsed.lines) {
    seen.add(line.id);
    const record = baselines[line.id];
    const assets = assetKeysFor(line, langs, primary).map((key) => {
      const base = record?.assets?.[key]?.text;
      const { kind, reasons } = classify(base, line.text);
      return { key, ...splitAssetKey(key), kind, reasons, baselineText: base ?? null };
    });
    assets.forEach(count);
    const status = worst(assets.map((a) => a.kind));
    lineCounts[status] += 1;
    const before = referenceBaseline(record, primary);
    out.push({
      id: line.id,
      chapter: line.chapter,
      character: line.character,
      actor: line.actor,
      isQuest: line.isQuest,
      text: line.text,
      baselineText: before ?? null,
      status,
      assets,
      diff: status === CHANGE.NONE ? null : wordDiff(before ?? '', line.text),
    });
  }

  // Lines that were recorded but are no longer in the script.
  for (const [lineId, record] of Object.entries(baselines)) {
    if (seen.has(lineId)) continue;
    const assets = Object.entries(record.assets || {}).map(([key, value]) => ({
      key, ...splitAssetKey(key), kind: CHANGE.REMOVED, reasons: ['line-removed'], baselineText: value.text,
    }));
    if (assets.length === 0) continue;
    assets.forEach(count);
    lineCounts.removed += 1;
    const before = referenceBaseline(record, primary) ?? '';
    out.push({
      id: lineId,
      chapter: record.chapter ?? '',
      character: record.character ?? '',
      actor: record.actor ?? '',
      isQuest: Boolean(record.isQuest),
      text: null,
      baselineText: before,
      status: CHANGE.REMOVED,
      assets,
      diff: wordDiff(before, ''),
    });
  }

  const ripple = findRipple({
    lines: parsed.lines,
    glossary: parsed.glossary,
    baselineTextOf: (id) => Object.values(baselines[id]?.assets || {}).map((x) => x.text),
    decisions,
  });

  const rippleCounts = { open: 0, confirmed: 0, dismissed: 0 };
  ripple.candidates.forEach((c) => { rippleCounts[c.status] += 1; });

  return {
    lines: out,
    ripple,
    issues: parsed.issues,
    summary: {
      totalLines: parsed.lines.length,
      lines: lineCounts,
      assets: assetCounts,
      byLanguage,
      ripple: rippleCounts,
      chapters: [...new Set(parsed.lines.map((l) => l.chapter))],
      actors: [...new Set(parsed.lines.map((l) => l.actor).filter(Boolean))],
      languages: langs,
      needsAction: assetCounts.retake + assetCounts.review + assetCounts.removed + rippleCounts.open > 0,
    },
  };
}

/** Baseline records that mark the given lines (or all) as recorded from current text. */
export function recordBaselines({ parsed, baselines = {}, languages, primary, lineIds = null, assetKeys = null, by, at }) {
  const langs = languages.includes(primary) ? languages : [primary, ...languages];
  const wanted = lineIds ? new Set(lineIds) : null;
  const updated = {};
  for (const line of parsed.lines) {
    if (wanted && !wanted.has(line.id)) continue;
    const prev = baselines[line.id]?.assets || {};
    const assets = { ...prev };
    for (const key of assetKeysFor(line, langs, primary)) {
      if (assetKeys && !assetKeys.includes(key)) continue;
      assets[key] = { text: line.text, at, by };
    }
    updated[line.id] = {
      lineId: line.id, chapter: line.chapter, character: line.character, actor: line.actor, isQuest: line.isQuest, assets,
    };
  }
  return updated;
}

export { RIPPLE_STATUS };
