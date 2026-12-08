import Resolver from '@forge/resolver';
import { CORE_VERSION } from './core/index.js';
import * as store from './services/store.js';
import { analyzePage, trackPage, markRecorded } from './services/analysis.js';
import { parsePageRef, userCanView, RateLimitedError, PageAccessError } from './services/confluence.js';

export { onPageEvent, analysisConsumer } from './triggers.js';

const resolver = new Resolver();
const LANG_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

/** Uniform result shape so the UI can show clear error states. */
function define(name, fn) {
  resolver.define(name, async (req) => {
    try {
      return { ok: true, data: await fn(req.payload || {}, req.context || {}) };
    } catch (e) {
      const known = e instanceof RateLimitedError || e instanceof PageAccessError || e.userFacing;
      if (!known) console.error(`RetakeRadar resolver ${name} failed`, e);
      return {
        ok: false,
        error: known || e.issues ? e.message : 'Something went wrong. Please try again.',
        issues: e.issues || undefined,
      };
    }
  });
}

function userError(message) {
  const e = new Error(message);
  e.userFacing = true;
  return e;
}

async function requirePage(payload) {
  const pageId = parsePageRef(payload.pageId);
  if (!pageId) throw userError('Enter a Confluence page URL or numeric page ID.');
  if (!(await store.isTracked(pageId))) throw userError('This page is not tracked by RetakeRadar.');
  if (!(await userCanView(pageId))) throw new PageAccessError(404);
  return pageId;
}

define('health', () => ({ core: CORE_VERSION }));

define('getOverview', async () => {
  const [pages, settings] = await Promise.all([store.listTrackedPages(), store.getSettings()]);
  const visible = [];
  for (const page of pages) {
     
    if (await userCanView(page.pageId)) visible.push(page);
  }
  return { pages: visible, settings };
});

define('trackPage', async ({ pageRef }, { accountId }) => {
  const pageId = parsePageRef(pageRef);
  if (!pageId) throw userError('Enter a Confluence page URL or numeric page ID.');
  return trackPage(pageId, accountId);
});

define('untrackPage', async (payload) => {
  const pageId = await requirePage(payload);
  await store.removeTrackedPage(pageId);
  return { pageId };
});

define('getAnalysis', async (payload) => {
  const pageId = await requirePage(payload);
  const stored = await store.loadAnalysis(pageId);
  return stored || analyzePage(pageId, { asUser: true, trigger: 'manual' });
});

define('rescan', async (payload) => {
  const pageId = await requirePage(payload);
  return analyzePage(pageId, { asUser: true, trigger: 'manual' });
});

define('markRecorded', async (payload, { accountId }) => {
  const pageId = await requirePage(payload);
  const lineIds = Array.isArray(payload.lineIds) ? payload.lineIds.map(String) : null;
  const assetKeys = Array.isArray(payload.assetKeys) ? payload.assetKeys.map(String) : null;
  return markRecorded(pageId, { lineIds, assetKeys, accountId });
});

define('setRippleStatus', async (payload, { accountId }) => {
  const pageId = await requirePage(payload);
  if (!['open', 'confirmed', 'dismissed'].includes(payload.status)) throw userError('Unknown status.');
  if (typeof payload.key !== 'string' || payload.key.length > 600) throw userError('Unknown contradiction.');
  await store.setDecision(pageId, payload.key, payload.status, accountId);
  return analyzePage(pageId, { asUser: true, trigger: 'ripple-decision' });
});

define('saveSettings', async ({ settings }) => {
  const current = await store.getSettings();
  const languages = [...new Set((settings?.languages || current.languages).map((l) => String(l).trim()))]
    .filter((l) => LANG_RE.test(l));
  const primary = LANG_RE.test(settings?.primary) ? settings.primary : current.primary;
  if (!languages.includes(primary)) languages.unshift(primary);
  const next = {
    ...current,
    primary,
    languages,
    jiraProjectKey: String(settings?.jiraProjectKey ?? current.jiraProjectKey).trim().toUpperCase().slice(0, 20),
    currency: String(settings?.currency ?? current.currency).trim().toUpperCase().slice(0, 3) || 'USD',
  };
  return store.saveSettings(next);
});

export const handler = resolver.getDefinitions();
