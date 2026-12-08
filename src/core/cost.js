// Decision cost estimate: "keep the edit" vs "revert".
//   cost = session fee per actor + rate per line × lines   (per language)
// Rates are user-entered; results are always labelled as an estimate.
import { assetKeysFor, splitAssetKey } from './analyze.js';

const EMPTY_RATE = { sessionFee: 0, perLine: 0, subtitlePerLine: 0 };

function bucket() {
  return { voiceLines: 0, textLines: 0, voices: new Set(), sessionFees: 0, lineCost: 0, textCost: 0, total: 0 };
}

/** Who performs an asset: English actor for source audio, the character's voice for a dub. */
function performer(line, type) {
  if (type === 'audio') return line.actor || line.character;
  if (type === 'dub') return line.character;
  return null;
}

function addAsset(buckets, line, assetKey) {
  const { type, lang } = splitAssetKey(assetKey);
  const b = buckets[lang] || (buckets[lang] = bucket());
  if (type === 'audio' || type === 'dub') {
    b.voiceLines += 1;
    b.voices.add(performer(line, type));
  } else {
    b.textLines += 1;
  }
}

function price(buckets, rates, languages) {
  const out = {};
  let total = 0;
  const missingRates = [];
  for (const lang of languages) {
    const b = buckets[lang] || bucket();
    const r = { ...EMPTY_RATE, ...(rates[lang] || {}) };
    if (!rates[lang] && (b.voiceLines || b.textLines)) missingRates.push(lang);
    const sessionFees = b.voices.size * Number(r.sessionFee || 0);
    const lineCost = b.voiceLines * Number(r.perLine || 0);
    const textCost = b.textLines * Number(r.subtitlePerLine || 0);
    out[lang] = {
      voiceLines: b.voiceLines,
      textLines: b.textLines,
      voices: [...b.voices].sort(),
      sessionFees,
      lineCost,
      textCost,
      total: sessionFees + lineCost + textCost,
    };
    total += out[lang].total;
  }
  return { byLanguage: out, total, missingRates };
}

/**
 * @param {object} args
 * @param {Array} args.lines analysed lines (changed lines are enough)
 * @param {Array} args.candidates ripple candidates
 * @param {{languages:string[], primary:string, rates:object}} args.settings
 */
export function estimateDecision({ lines, candidates = [], settings }) {
  const { languages, primary, rates = {} } = settings;
  const keep = {};
  const revert = {};
  const keepLines = new Set();
  const revertLines = new Set();

  for (const line of lines) {
    if (line.status === 'none' || line.text === null) continue; // removed lines cost nothing to keep or revert here
    const stale = line.assets.filter((a) => a.kind === 'retake' || a.kind === 'new');
    const madeFromNew = line.assets.filter((a) => a.kind === 'none');
    if (stale.length) keepLines.add(line.id);
    stale.forEach((a) => addAsset(keep, line, a.key));
    // Reverting only matters for lines whose words changed: assets already redone from the new text must be redone again.
    if (line.status === 'retake' && madeFromNew.length) {
      revertLines.add(line.id);
      madeFromNew.forEach((a) => addAsset(revert, line, a.key));
    }
  }

  // Confirmed contradictions: those lines will be rewritten, so all their assets are redone.
  for (const c of candidates) {
    if (c.status !== 'confirmed' || keepLines.has(c.lineId)) continue;
    keepLines.add(c.lineId);
    assetKeysFor({ actor: c.actor, isQuest: c.isQuest }, languages, primary)
      .forEach((key) => addAsset(keep, { actor: c.actor, character: c.character }, key));
  }

  const review = lines.filter((l) => l.status === 'review').length;
  return {
    estimate: true,
    currency: settings.currency || 'USD',
    keep: { ...price(keep, rates, languages), lines: [...keepLines] },
    revert: { ...price(revert, rates, languages), lines: [...revertLines] },
    reviewLines: review,
  };
}
