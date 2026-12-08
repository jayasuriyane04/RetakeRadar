// Decision view (keep vs revert), Jira context, and turning the decision into work.
import { parseScript } from '../core/parser.js';
import { analyzeScript } from '../core/analyze.js';
import { estimateDecision } from '../core/cost.js';
import { planTasks, taskDescription } from '../core/tasks.js';
import { revertLinesInStorage } from '../core/revert.js';
import { fetchPage, updatePageBody, userCanEdit } from './confluence.js';
import { analyzePage, markRecorded } from './analysis.js';
import * as store from './store.js';
import * as jira from './jira.js';

const pageUrlOf = (page) => (page.base && page.webui ? `${page.base}${page.webui}` : null);

export function affected(analysis) {
  const lineIds = new Set();
  const chapters = new Set();
  const termIds = new Set();
  for (const l of analysis.lines) {
    if (l.status === 'none') continue;
    lineIds.add(l.id);
    if (l.chapter) chapters.add(l.chapter);
  }
  for (const c of analysis.ripple.candidates) {
    if (c.status === 'dismissed') continue;
    lineIds.add(c.lineId);
    chapters.add(c.chapter);
  }
  for (const ch of analysis.ripple.changes) {
    termIds.add(ch.from.id);
    if (ch.to) termIds.add(ch.to.id);
  }
  return { lineIds: [...lineIds], chapters: [...chapters], termIds: [...termIds] };
}

export async function taskStatuses(pageId) {
  const tasks = await store.getTasks(pageId);
  const entries = Object.entries(tasks);
  const results = await Promise.all(entries.map(async ([groupKey, t]) => {
    const issue = await jira.getIssue(t.issueKey).catch(() => null);
    return { groupKey, issueKey: t.issueKey, summary: issue?.summary || t.summary, status: issue?.status || 'Unknown', statusCategory: issue?.statusCategory || null, missing: !issue };
  }));
  return results;
}

export async function decisionView(pageId) {
  const analysis = (await store.loadAnalysis(pageId)) || (await analyzePage(pageId, { asUser: true }));
  const settings = await store.getSettings();
  const cost = estimateDecision({ lines: analysis.lines, candidates: analysis.ripple.candidates, settings });
  const planned = planTasks({
    lines: analysis.lines, candidates: analysis.ripple.candidates, settings, pageId, pageTitle: analysis.title,
  }).map((g) => ({ groupKey: g.groupKey, summary: g.summary, lines: g.items.length }));

  let linked = [];
  let tasks = [];
  let jiraError = null;
  try {
    [linked, tasks] = await Promise.all([jira.linkedIssues(affected(analysis)), taskStatuses(pageId)]);
  } catch (e) {
    jiraError = e.userFacing ? e.message : 'Could not reach Jira.';
    if (!e.userFacing) console.error('RetakeRadar jira context failed', e);
  }

  return {
    pageId: String(pageId),
    version: analysis.version,
    canEdit: await userCanEdit(pageId).catch(() => false),
    cost,
    planned,
    linked,
    tasks,
    jiraError,
    jiraProjectKey: settings.jiraProjectKey,
    decision: await store.getDecision(pageId),
  };
}

/** Create/update open tasks for the plan; close tasks whose work is no longer needed. */
async function syncTasks(pageId, analysis, page, { create, closeReason }) {
  const settings = await store.getSettings();
  const groups = planTasks({
    lines: analysis.lines, candidates: analysis.ripple.candidates, settings, pageId, pageTitle: analysis.title,
  });
  const existing = await store.getTasks(pageId);
  const next = {};
  const report = { created: [], updated: [], unchanged: [], closed: [] };

  for (const g of groups) {
    const rec = existing[g.groupKey];
    const issue = rec ? await jira.getIssue(rec.issueKey) : null;
    const description = taskDescription(g, { pageTitle: analysis.title, pageUrl: pageUrlOf(page) });
    if (issue && issue.statusCategory !== 'done') {
      if (rec.fingerprint !== g.fingerprint) {
        await jira.updateIssue(rec.issueKey, { summary: g.summary, description });
        await jira.addComment(rec.issueKey, 'RetakeRadar updated this task: the script changed again.');
        report.updated.push(rec.issueKey);
      } else {
        report.unchanged.push(rec.issueKey);
      }
      next[g.groupKey] = { issueKey: rec.issueKey, fingerprint: g.fingerprint, summary: g.summary };
    } else if (create) {
      if (!settings.jiraProjectKey) {
        const e = new Error('Choose a Jira project in Settings before creating retake tasks.');
        e.userFacing = true;
        throw e;
      }
      const key = await jira.createIssue({
        projectKey: settings.jiraProjectKey, summary: g.summary, description, labels: g.labels,
      });
      report.created.push(key);
      next[g.groupKey] = { issueKey: key, fingerprint: g.fingerprint, summary: g.summary };
    }
  }

  for (const [groupKey, rec] of Object.entries(existing)) {
    if (next[groupKey]) continue;
    const issue = await jira.getIssue(rec.issueKey);
    if (issue && issue.statusCategory !== 'done') {
      await jira.closeIssue(rec.issueKey, closeReason);
      report.closed.push(rec.issueKey);
    }
  }

  await store.saveTasks(pageId, next);
  return report;
}

export async function keepEdit(pageId, accountId) {
  const page = await fetchPage(pageId, { asUser: true });
  const analysis = await analyzePage(pageId, { asUser: true, trigger: 'decision', page });
  const report = await syncTasks(pageId, analysis, page, {
    create: true, closeReason: 'RetakeRadar: this retake is no longer needed.',
  });
  await store.saveDecision(pageId, { choice: 'keep', by: accountId, at: new Date().toISOString(), version: page.version });
  return { report, view: await decisionView(pageId) };
}

/** Text the stale assets were made from: the most common baseline among stale assets. */
function revertTarget(line) {
  const counts = new Map();
  for (const a of line.assets) {
    if (a.kind === 'none' || a.baselineText == null) continue;
    counts.set(a.baselineText, (counts.get(a.baselineText) || 0) + 1);
  }
  let best = null;
  for (const [text, n] of counts) if (!best || n > best[1]) best = [text, n];
  return best ? best[0] : null;
}

export async function revertEdit(pageId, accountId) {
  const page = await fetchPage(pageId, { asUser: true });
  const [settings, baselines, decisions] = await Promise.all([
    store.getSettings(), store.loadBaselines(pageId), store.getDecisions(pageId),
  ]);
  const full = analyzeScript({
    parsed: parseScript(page.storage), baselines, languages: settings.languages, primary: settings.primary, decisions,
  });
  const targets = {};
  for (const line of full.lines) {
    if (line.text === null || !['retake', 'review'].includes(line.status)) continue;
    const text = revertTarget(line);
    if (text !== null && text !== line.text) targets[line.id] = text;
  }

  let reverted = [];
  let missing = [];
  let current = page;
  if (Object.keys(targets).length) {
    const edit = revertLinesInStorage(page.storage, targets);
    ({ reverted, missing } = edit);
    if (reverted.length) {
      await updatePageBody(page, edit.storage, `RetakeRadar: reverted ${reverted.length} line(s) to their recorded text`);
      current = await fetchPage(pageId, { asUser: true });
    }
  }
  const analysis = await analyzePage(pageId, { asUser: true, trigger: 'revert', page: current });
  let report = { created: [], updated: [], unchanged: [], closed: [] };
  let jiraError = null;
  try {
    report = await syncTasks(pageId, analysis, current, {
      create: false, closeReason: 'RetakeRadar: the script edit was reverted, so this retake is no longer needed.',
    });
  } catch (e) {
    jiraError = e.userFacing ? e.message : 'Could not update Jira tasks.';
  }
  await store.saveDecision(pageId, { choice: 'revert', by: accountId, at: new Date().toISOString(), version: current.version });
  return { reverted, missing, report, jiraError, view: await decisionView(pageId) };
}

// ---- Jira issue panel --------------------------------------------------------

async function groupForIssue(issueKey) {
  const link = await store.taskForIssue(issueKey);
  if (!link) return null;
  const tasks = await store.getTasks(link.pageId);
  if (tasks[link.groupKey]?.issueKey !== issueKey) return { link, group: null, analysis: null };
  const analysis = await store.loadAnalysis(link.pageId);
  if (!analysis) return { link, group: null, analysis: null };
  const settings = await store.getSettings();
  const group = planTasks({
    lines: analysis.lines, candidates: analysis.ripple.candidates, settings, pageId: link.pageId, pageTitle: analysis.title,
  }).find((g) => g.groupKey === link.groupKey) || null;
  return { link, group, analysis };
}

export async function issuePanel(issueKey) {
  const found = await groupForIssue(issueKey);
  if (!found) return { linked: false };
  const { link, group, analysis } = found;
  const diffs = new Map((analysis?.lines || []).map((l) => [l.id, l.diff]));
  return {
    linked: true,
    pageId: link.pageId,
    pageTitle: analysis?.title || null,
    webui: analysis?.webui || null,
    analyzedAt: analysis?.analyzedAt || null,
    summary: group?.summary || null,
    items: (group?.items || []).map((it) => ({ ...it, diff: diffs.get(it.lineId) || null })),
  };
}

/** "Mark as recorded" from the Jira issue: update baselines for this task's lines and assets. */
export async function markTaskRecorded(issueKey, accountId) {
  const found = await groupForIssue(issueKey);
  if (!found?.group) {
    const e = new Error('Nothing left to record for this task.');
    e.userFacing = true;
    throw e;
  }
  const { link, group } = found;
  const items = group.items.filter((it) => it.reason !== 'contradiction');
  if (!items.length) {
    const e = new Error('The remaining lines still need rewriting in the script before they can be recorded.');
    e.userFacing = true;
    throw e;
  }
  await markRecorded(link.pageId, {
    lineIds: items.map((it) => it.lineId),
    assetKeys: [...new Set(items.flatMap((it) => it.assetKeys))],
    accountId,
  });
  const after = await issuePanel(issueKey);
  if (!after.items?.length) {
    const tasks = await store.getTasks(link.pageId);
    delete tasks[link.groupKey];
    await store.saveTasks(link.pageId, tasks);
    await jira.closeIssue(issueKey, 'RetakeRadar: all lines in this task were marked as recorded.');
    return { ...after, closed: true };
  }
  return after;
}
