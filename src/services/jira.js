// Jira: linked work for context, and retake tasks. All calls run as the current
// user, so Jira's own permissions decide what they can see and create.
import api, { route } from '@forge/api';

const DONE = 'done';
const SOON_DAYS = 7;

export class JiraError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'JiraError';
    this.userFacing = true;
    this.status = status;
  }
}

async function jira(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await api.asUser().requestJira(path, {
      method,
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    console.warn('RetakeRadar: Jira request failed', e?.name, e?.message);
    throw new JiraError(
      'Jira is not connected to RetakeRadar on this site yet. An admin connects it by installing RetakeRadar in Jira.',
      0,
    );
  }
  if (res.status === 429) throw new JiraError('Jira is rate limiting requests. Try again in a minute.', 429);
  if (res.status === 401 || res.status === 403) {
    throw new JiraError('You do not have permission to do this in Jira.', res.status);
  }
  if (res.status === 204) return null;
  if (!res.ok) {
    let detail = '';
    try {
      const err = await res.json();
      detail = [...(err.errorMessages || []), ...Object.values(err.errors || {})].join(' ');
    } catch { /* no body */ }
    throw new JiraError(`Jira returned ${res.status}${detail ? `: ${detail}` : ''}`, res.status);
  }
  return res.json();
}

const quote = (s) => `"${String(s).replace(/(["\\])/g, '\\$1')}"`;

export async function searchIssues(jql, fields, max = 200) {
  const issues = [];
  let nextPageToken;
  do {
    const data = await jira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: { jql, fields, maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) },
    });
    issues.push(...(data.issues || []));
    nextPageToken = data.nextPageToken;
  } while (nextPageToken && issues.length < max);
  return issues;
}

export async function listProjects() {
  const data = await jira(route`/rest/api/3/project/search?maxResults=50&orderBy=name`);
  return (data.values || []).map((p) => ({ key: p.key, name: p.name }));
}

/** Issue type to use for retake tasks: "Task" if available, else the first standard type. */
async function taskIssueType(projectKey) {
  const project = await jira(route`/rest/api/3/project/${projectKey}`);
  const types = (project.issueTypes || []).filter((t) => !t.subtask);
  const pick = types.find((t) => t.name.toLowerCase() === 'task') || types[0];
  if (!pick) throw new JiraError(`Project ${projectKey} has no issue type RetakeRadar can use.`, 400);
  return pick.id;
}

function summarise(issue, today = new Date()) {
  const f = issue.fields || {};
  const category = f.status?.statusCategory?.key;
  const due = f.duedate ? new Date(`${f.duedate}T23:59:59Z`) : null;
  const days = due ? Math.ceil((due - today) / 86_400_000) : null;
  let warning = null;
  if (category === DONE) warning = 'done';
  else if (days !== null && days < 0) warning = 'overdue';
  else if (days !== null && days <= SOON_DAYS) warning = 'due-soon';
  return {
    key: issue.key,
    summary: f.summary,
    status: f.status?.name,
    statusCategory: category,
    assignee: f.assignee?.displayName || null,
    dueDate: f.duedate || null,
    daysToDue: days,
    labels: f.labels || [],
    warning,
  };
}

/**
 * Issues linked to the script by labels line-<id>, chapter-<n>, term-<id>.
 * Returns each issue with the reason it is affected.
 */
export async function linkedIssues({ lineIds, chapters, termIds }) {
  const labels = [
    ...lineIds.map((id) => `line-${id}`),
    ...chapters.map((c) => `chapter-${c}`),
    ...termIds.map((t) => `term-${t}`),
  ].filter((l) => !/\s/.test(l));
  if (!labels.length) return [];
  const out = [];
  for (let i = 0; i < labels.length; i += 50) {
    const chunk = labels.slice(i, i + 50);
    const found = await searchIssues(
      `labels in (${chunk.map(quote).join(', ')}) AND labels != "retakeradar" ORDER BY duedate ASC`,
      ['summary', 'status', 'assignee', 'duedate', 'labels'],
    );
    out.push(...found);
  }
  const seen = new Set();
  const wanted = new Set(labels);
  return out
    .filter((i) => (seen.has(i.key) ? false : seen.add(i.key)))
    .map((i) => {
      const s = summarise(i);
      return { ...s, matchedLabels: s.labels.filter((l) => wanted.has(l)) };
    });
}

export async function getIssue(key) {
  try {
    const issue = await jira(route`/rest/api/3/issue/${key}?fields=summary,status,assignee,duedate,labels`);
    return summarise(issue);
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

export async function createIssue({ projectKey, summary, description, labels, dueDate }) {
  const issuetypeId = await taskIssueType(projectKey);
  const created = await jira(route`/rest/api/3/issue`, {
    method: 'POST',
    body: {
      fields: {
        project: { key: projectKey },
        issuetype: { id: issuetypeId },
        summary,
        description,
        labels,
        ...(dueDate ? { duedate: dueDate } : {}),
      },
    },
  });
  return created.key;
}

export async function updateIssue(key, { summary, description, dueDate }) {
  const fields = { summary, description, ...(dueDate ? { duedate: dueDate } : {}) };
  await jira(route`/rest/api/3/issue/${key}`, { method: 'PUT', body: { fields } });
}

export async function addComment(key, message) {
  await jira(route`/rest/api/3/issue/${key}/comment`, {
    method: 'POST',
    body: { body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: message }] }] } },
  });
}

/** Move an issue to a Done-category status, if the workflow allows it. Returns true on success. */
export async function closeIssue(key, comment) {
  const data = await jira(route`/rest/api/3/issue/${key}/transitions`);
  const done = (data.transitions || []).find((t) => t.to?.statusCategory?.key === DONE);
  if (comment) await addComment(key, comment);
  if (!done) return false;
  await jira(route`/rest/api/3/issue/${key}/transitions`, { method: 'POST', body: { transition: { id: done.id } } });
  return true;
}
