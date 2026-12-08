// Orchestration: Confluence page + stored baselines/settings → analysis.
import { parseScript } from '../core/parser.js';
import { analyzeScript, recordBaselines } from '../core/analyze.js';
import { fetchPage } from './confluence.js';
import * as store from './store.js';

/** Keep stored analysis small: drop unchanged lines (the page itself is the full record). */
function compact(result) {
  return {
    ...result,
    lines: result.lines
      .filter((l) => l.status !== 'none')
      .map((l) => ({ ...l, assets: l.assets.map(({ baselineText, ...a }) => a) })),
  };
}

export async function analyzePage(pageId, { asUser = true, trigger = 'manual', page: prefetched } = {}) {
  const page = prefetched || (await fetchPage(pageId, { asUser }));
  const [settings, baselines, decisions] = await Promise.all([
    store.getSettings(),
    store.loadBaselines(pageId),
    store.getDecisions(pageId),
  ]);
  const parsed = parseScript(page.storage);
  const result = analyzeScript({
    parsed, baselines, languages: settings.languages, primary: settings.primary, decisions,
  });
  const analysis = {
    pageId: String(pageId),
    title: page.title,
    webui: page.webui,
    version: page.version,
    analyzedAt: new Date().toISOString(),
    trigger,
    ...compact(result),
  };
  await store.saveAnalysis(pageId, analysis);
  await store.upsertTrackedPage({
    pageId: String(pageId), title: page.title, spaceId: page.spaceId, webui: page.webui,
    version: page.version, analyzedAt: analysis.analyzedAt, summary: analysis.summary,
  });
  return analysis;
}

/**
 * Start tracking a page. Its current text becomes the baseline for every asset
 * ("this is what was recorded"), unless baselines already exist.
 */
export async function trackPage(pageId, accountId) {
  const page = await fetchPage(pageId, { asUser: true });
  const parsed = parseScript(page.storage);
  if (parsed.lines.length === 0) {
    const err = new Error(parsed.issues.find((i) => i.level === 'error')?.message || 'No script lines found on this page.');
    err.issues = parsed.issues;
    throw err;
  }
  const existing = await store.loadBaselines(pageId);
  if (Object.keys(existing).length === 0) {
    const settings = await store.getSettings();
    const records = recordBaselines({
      parsed, languages: settings.languages, primary: settings.primary,
      by: accountId, at: new Date().toISOString(),
    });
    await store.replaceBaselines(pageId, records);
  }
  return analyzePage(pageId, { asUser: true, trigger: 'track', page });
}

/**
 * "Mark as recorded": the current text becomes the baseline for the given lines
 * (all lines if lineIds is null) and assets (all if assetKeys is null).
 * Removed lines are forgotten when marking everything.
 */
export async function markRecorded(pageId, { lineIds = null, assetKeys = null, accountId }) {
  const page = await fetchPage(pageId, { asUser: true });
  const parsed = parseScript(page.storage);
  const [settings, baselines] = await Promise.all([store.getSettings(), store.loadBaselines(pageId)]);
  const updated = recordBaselines({
    parsed, baselines, languages: settings.languages, primary: settings.primary,
    lineIds, assetKeys, by: accountId, at: new Date().toISOString(),
  });
  const current = new Set(parsed.lines.map((l) => l.id));
  const gone = Object.keys(baselines).filter((id) => !current.has(id) && (!lineIds || lineIds.includes(id)));
  const all = { ...baselines, ...updated };
  for (const id of gone) delete all[id];
  await store.replaceBaselines(pageId, all); // one write: update and forget removed lines
  return analyzePage(pageId, { asUser: true, trigger: 'recorded', page });
}
