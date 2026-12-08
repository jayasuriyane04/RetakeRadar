// Rovo actions / MCP tools. Read-only (actionVerb GET). Every call re-analyses the
// page as the asking user, so Confluence permissions apply exactly as in the UI.
import { chapterReadiness, changeImpact, recordingPlan } from '../core/agent.js';
import { parsePageRef, userCanView, PageAccessError, RateLimitedError } from './confluence.js';
import { analyzePage } from './analysis.js';
import { affected, taskStatuses } from './decision.js';
import * as store from './store.js';
import * as jira from './jira.js';

const MAX_LISTED = 15;

class Answer extends Error {
  constructor(body) {
    super('answer');
    this.body = body;
  }
}

/** Tracked pages this user may view (titles of others are never revealed). */
async function visibleTrackedPages() {
  const pages = (await store.listTrackedPages()).slice(-50);
  const checks = await Promise.all(pages.map(async (p) => ((await userCanView(p.pageId)) ? p : null)));
  return checks.filter(Boolean);
}

/**
 * Work out which script page is meant: an explicit page URL/ID, a title fragment,
 * the Confluence page the user is viewing, or the only tracked page.
 */
async function resolvePage(input, payloadContext) {
  const text = String(input || '').trim();
  const fromRef = text && parsePageRef(text);
  const ctxPage = payloadContext?.confluence?.contentId ? String(payloadContext.confluence.contentId) : null;

  const candidate = fromRef || (!text ? ctxPage : null);
  if (candidate && (await store.isTracked(candidate))) return candidate;
  if (fromRef) {
    throw new Answer({ found: false, message: `Page ${fromRef} is not tracked by RetakeRadar. Track it from the RetakeRadar dashboard first.` });
  }

  const pages = await visibleTrackedPages();
  if (!pages.length) {
    throw new Answer({ found: false, message: 'No script pages are tracked yet. Open RetakeRadar in Confluence and track a page or load the sample game.' });
  }
  let matches = pages;
  if (text) {
    const needle = text.toLowerCase();
    matches = pages.filter((p) => p.title.toLowerCase().includes(needle));
  }
  if (matches.length === 1) return matches[0].pageId;
  if (!text && pages.length === 1) return pages[0].pageId;
  throw new Answer({
    found: false,
    message: matches.length
      ? 'Several tracked script pages match. Ask the user which one.'
      : `No tracked script page matches "${text}". Ask the user which one.`,
    trackedPages: (matches.length ? matches : pages).slice(0, MAX_LISTED).map((p) => ({ title: p.title, pageId: p.pageId })),
  });
}

async function load(input, payloadContext) {
  const pageId = await resolvePage(input, payloadContext);
  const [analysis, settings] = await Promise.all([
    analyzePage(pageId, { asUser: true, trigger: 'agent' }),
    store.getSettings(),
  ]);
  return { pageId, analysis, settings };
}

async function jiraContext(pageId, analysis) {
  try {
    const [linked, tasks] = await Promise.all([jira.linkedIssues(affected(analysis)), taskStatuses(pageId)]);
    return { linked, tasks, jiraError: null };
  } catch (e) {
    return { linked: [], tasks: [], jiraError: e.userFacing ? e.message : 'Jira was not reachable, so Jira context is missing.' };
  }
}

/** Run an action body, turning expected failures into plain answers for the agent. */
async function run(name, fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Answer) return e.body;
    if (e instanceof PageAccessError) {
      return { found: false, message: 'You do not have access to that page, or it no longer exists.' };
    }
    if (e instanceof RateLimitedError) {
      return { found: false, message: 'Confluence is rate limiting requests. Try again in a minute.' };
    }
    if (e.userFacing) return { found: false, message: e.message };
    console.error(`RetakeRadar action ${name} failed`, e);
    return { found: false, message: 'RetakeRadar could not answer this right now.' };
  }
}

export function checkChapterReadiness(payload) {
  return run('check-chapter-readiness', async () => {
    const { pageId, analysis, settings } = await load(payload?.page, payload?.context);
    const { linked, tasks, jiraError } = await jiraContext(pageId, analysis);
    return { ...chapterReadiness({ analysis, settings, chapter: payload?.chapter, tasks, linked }), jiraError };
  });
}

export function explainChangeImpact(payload) {
  return run('explain-change-impact', async () => {
    const { analysis, settings } = await load(payload?.page, payload?.context);
    return changeImpact({ analysis, settings, lineId: payload?.lineId });
  });
}

export function planRecordingSession(payload) {
  return run('plan-recording-session', async () => {
    const { pageId, analysis, settings } = await load(payload?.page, payload?.context);
    const { tasks, jiraError } = await jiraContext(pageId, analysis);
    return { ...recordingPlan({ analysis, settings, actor: payload?.actor, language: payload?.language, tasks }), jiraError };
  });
}
