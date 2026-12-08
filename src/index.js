import Resolver from '@forge/resolver';
import { CORE_VERSION } from './core/index.js';
import * as store from './services/store.js';
import { analyzePage, trackPage, markRecorded } from './services/analysis.js';
import {
  parsePageRef, userCanView, userCanEdit, listSpaces, RateLimitedError, PageAccessError,
} from './services/confluence.js';
import {
  decisionView, keepEdit, revertEdit, issuePanel, markTaskRecorded,
} from './services/decision.js';
import { listProjects } from './services/jira.js';
import { loadSample } from './services/sample.js';

export { onPageEvent, analysisConsumer } from './triggers.js';

const resolver = new Resolver();
const LANG_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
const MAX_IDS = 5000;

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

/** Story decisions (contradictions, keep, revert, stop tracking) need edit rights on the script page. */
async function requireEditablePage(payload) {
  const pageId = await requirePage(payload);
  if (!(await userCanEdit(pageId))) {
    throw userError('You need edit permission on this script page to do that.');
  }
  return pageId;
}

/** Visible pages, checked in small parallel batches to stay well inside the resolver time limit. */
async function visiblePages(pages) {
  const out = [];
  for (let i = 0; i < pages.length; i += 10) {
    const batch = pages.slice(i, i + 10);
    const ok = await Promise.all(batch.map((p) => userCanView(p.pageId)));
    batch.forEach((p, j) => ok[j] && out.push(p));
  }
  return out;
}

/**
 * Team settings are shared, so changing them needs edit rights on at least one tracked
 * script page (anyone may set things up before the first page is tracked).
 */
async function requireTeamEditor() {
  const pages = await store.listTrackedPages();
  if (!pages.length) return;
  for (let i = 0; i < pages.length; i += 10) {
    const ok = await Promise.all(pages.slice(i, i + 10).map((p) => userCanEdit(p.pageId).catch(() => false)));
    if (ok.some(Boolean)) return;
  }
  throw userError('Only people who can edit a tracked script page can change RetakeRadar settings.');
}

const idList = (value) => (Array.isArray(value) ? value.slice(0, MAX_IDS).map((v) => String(v).slice(0, 200)) : null);

define('health', () => ({ core: CORE_VERSION }));

define('getOverview', async () => {
  const [pages, settings] = await Promise.all([store.listTrackedPages(), store.getSettings()]);
  return { pages: await visiblePages(pages), settings };
});

define('trackPage', async ({ pageRef }, { accountId }) => {
  const pageId = parsePageRef(pageRef);
  if (!pageId) throw userError('Enter a Confluence page URL or numeric page ID.');
  return trackPage(pageId, accountId);
});

define('untrackPage', async (payload) => {
  const pageId = await requireEditablePage(payload);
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
  const lineIds = idList(payload.lineIds);
  const assetKeys = idList(payload.assetKeys);
  return store.withPageLock(pageId, () => markRecorded(pageId, { lineIds, assetKeys, accountId }));
});

define('setRippleStatus', async (payload, { accountId }) => {
  const pageId = await requireEditablePage(payload);
  if (!['open', 'confirmed', 'dismissed'].includes(payload.status)) throw userError('Unknown status.');
  // Only keys RetakeRadar itself produced for this page (or already decided) are accepted.
  const [current, decided] = await Promise.all([store.loadAnalysis(pageId), store.getDecisions(pageId)]);
  const known = new Set([...(current?.ripple?.candidates || []).map((c) => c.key), ...Object.keys(decided || {})]);
  if (typeof payload.key !== 'string' || !known.has(payload.key)) throw userError('That contradiction is no longer current. Re-scan the page.');
  await store.setDecision(pageId, payload.key, payload.status, accountId);
  return analyzePage(pageId, { asUser: true, trigger: 'ripple-decision' });
});

const money = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
};

define('saveSettings', async ({ settings }) => {
  await requireTeamEditor();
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

define('keepEdit', async (payload, { accountId }) => {
  const pageId = await requireEditablePage(payload);
  return store.withPageLock(pageId, () => keepEdit(pageId, accountId));
});

define('revertEdit', async (payload, { accountId }) => {
  const pageId = await requireEditablePage(payload);
  return store.withPageLock(pageId, () => revertEdit(pageId, accountId));
});

define('listProjects', () => listProjects());

define('listSpaces', () => listSpaces());

define('loadSample', async ({ spaceId, projectKey }, { accountId }) => {
  const key = projectKey ? String(projectKey).trim().toUpperCase() : '';
  if (key && !/^[A-Z][A-Z0-9_]{0,19}$/.test(key)) throw userError('That is not a valid Jira project key.');
  await requireTeamEditor(); // the sample sets team languages and demo rates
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
  return store.withPageLock(link.pageId, () => markTaskRecorded(issueKey, context.accountId));
});

export const handler = resolver.getDefinitions();

// Rovo actions / MCP tools (read-only).
export { checkChapterReadiness, explainChangeImpact, planRecordingSession } from './services/agent.js';
