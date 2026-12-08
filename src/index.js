import Resolver from '@forge/resolver';
import { CORE_VERSION } from './core/index.js';
import * as store from './services/store.js';
import { analyzePage, trackPage, markRecorded } from './services/analysis.js';
import {
  parsePageRef, userCanView, listSpaces, RateLimitedError, PageAccessError,
} from './services/confluence.js';
import {
  decisionView, keepEdit, revertEdit, issuePanel, markTaskRecorded,
} from './services/decision.js';
import { listProjects } from './services/jira.js';
import { loadSample } from './services/sample.js';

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

const money = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
};

define('saveSettings', async ({ settings }) => {
  const current = await store.getSettings();
  const languages = [...new Set((settings?.languages || current.languages).map((l) => String(l).trim()))]
    .filter((l) => LANG_RE.test(l))
    .slice(0, 30);
  const primary = LANG_RE.test(settings?.primary) ? settings.primary : current.primary;
  if (!languages.includes(primary)) languages.unshift(primary);
  const rates = {};
  const inputRates = settings?.rates || current.rates || {};
  for (const lang of languages) {
    if (!inputRates[lang]) continue;
    rates[lang] = {
      sessionFee: money(inputRates[lang].sessionFee),
      perLine: money(inputRates[lang].perLine),
      subtitlePerLine: money(inputRates[lang].subtitlePerLine),
    };
  }
  const projectKey = String(settings?.jiraProjectKey ?? current.jiraProjectKey).trim().toUpperCase();
  const next = {
    ...current,
    primary,
    languages,
    rates,
    jiraProjectKey: /^[A-Z][A-Z0-9_]{0,19}$/.test(projectKey) ? projectKey : '',
    currency: (String(settings?.currency ?? current.currency).trim().toUpperCase().match(/^[A-Z]{3}$/) || ['USD'])[0],
  };
  return store.saveSettings(next);
});

// ---- decision, Jira, sample --------------------------------------------------

define('getDecision', async (payload) => decisionView(await requirePage(payload)));

define('keepEdit', async (payload, { accountId }) => keepEdit(await requirePage(payload), accountId));

define('revertEdit', async (payload, { accountId }) => revertEdit(await requirePage(payload), accountId));

define('listProjects', () => listProjects());

define('listSpaces', () => listSpaces());

define('loadSample', async ({ spaceId, projectKey }, { accountId }) => {
  const key = projectKey ? String(projectKey).trim().toUpperCase() : '';
  if (key && !/^[A-Z][A-Z0-9_]{0,19}$/.test(key)) throw userError('That is not a valid Jira project key.');
  return loadSample({ spaceId: spaceId ? String(spaceId) : '', projectKey: key, accountId });
});

// ---- Jira issue panel (issue key comes from the platform context, not the client) ----

const issueKeyOf = (context) => context?.extension?.issue?.key;

define('getIssuePanel', async (_payload, context) => {
  const issueKey = issueKeyOf(context);
  if (!issueKey) throw userError('Open this panel from a Jira issue.');
  const data = await issuePanel(issueKey);
  if (data.linked && !(await userCanView(data.pageId))) {
    return { linked: true, noAccess: true };
  }
  return data;
});

define('markTaskRecorded', async (_payload, context) => {
  const issueKey = issueKeyOf(context);
  if (!issueKey) throw userError('Open this panel from a Jira issue.');
  const link = await store.taskForIssue(issueKey);
  if (!link || !(await userCanView(link.pageId))) throw new PageAccessError(404);
  return markTaskRecorded(issueKey, context.accountId);
});

export const handler = resolver.getDefinitions();

// Rovo actions / MCP tools (read-only).
export { checkChapterReadiness, explainChangeImpact, planRecordingSession } from './services/agent.js';
