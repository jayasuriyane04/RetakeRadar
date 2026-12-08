// Forge KVS persistence. Keys are prefix-structured so one page's data can be
// listed with a beginsWith query:
//   settings                    project settings
//   pages                       tracked script pages
//   bl:<page>:<line>            baseline (recorded source text) per line and asset
//   rp:<page>                   remembered ripple decisions
//   an:<page>:meta / :<n>       last analysis, chunked to stay under value limits
import { kvs, WhereConditions } from '@forge/kvs';

export const DEFAULT_SETTINGS = Object.freeze({
  primary: 'en',
  languages: ['en', 'fr', 'de'],
  jiraProjectKey: '',
  currency: 'USD',
  // Per language: session fee per actor, rate per recorded line, rate per subtitle line.
  rates: {},
});

const BATCH = 25; // documented max keys per batch operation
const CHUNK_CHARS = 150_000; // keep each stored value well under the object size limit

/** KVS keys allow [A-Za-z0-9:._-#\s]; encode anything else so any Line ID is safe. */
export function keyPart(value) {
  return String(value).replace(/[^A-Za-z0-9._-]/gu, (c) => `#${c.codePointAt(0).toString(16)}#`);
}

async function queryPrefix(prefix) {
  const out = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    out.push(...page.results);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

async function batchSet(items) {
  for (let i = 0; i < items.length; i += BATCH) {
    const result = await kvs.batchSet(items.slice(i, i + BATCH));
    if (result?.failedKeys?.length) {
      throw new Error(`Could not save ${result.failedKeys.length} records: ${result.failedKeys[0].error?.message}`);
    }
  }
}

async function batchDelete(keys) {
  for (let i = 0; i < keys.length; i += BATCH) {
    await kvs.batchDelete(keys.slice(i, i + BATCH).map((key) => ({ key })));
  }
}

// ---- settings -------------------------------------------------------------

export async function getSettings() {
  const saved = (await kvs.get('settings')) || {};
  return { ...DEFAULT_SETTINGS, ...saved, rates: { ...(saved.rates || {}) } };
}

export async function saveSettings(settings) {
  await kvs.set('settings', settings);
  return settings;
}

// ---- tracked pages --------------------------------------------------------

export async function listTrackedPages() {
  return (await kvs.get('pages')) || [];
}

export async function upsertTrackedPage(page) {
  const pages = await listTrackedPages();
  const next = pages.filter((p) => p.pageId !== page.pageId);
  next.push(page);
  await kvs.set('pages', next);
  return next;
}

export async function removeTrackedPage(pageId) {
  const pages = (await listTrackedPages()).filter((p) => p.pageId !== pageId);
  await kvs.set('pages', pages);
  const keys = [
    ...(await queryPrefix(`bl:${keyPart(pageId)}:`)).map((r) => r.key),
    ...(await queryPrefix(`an:${keyPart(pageId)}:`)).map((r) => r.key),
  ];
  await batchDelete(keys);
  await kvs.delete(`rp:${keyPart(pageId)}`);
  await kvs.delete(`dc:${keyPart(pageId)}`);
  // Jira tasks stay in Jira; only RetakeRadar's link to them is forgotten.
  await kvs.delete(`tk:${keyPart(pageId)}`);
  return pages;
}

export async function isTracked(pageId) {
  return (await listTrackedPages()).some((p) => p.pageId === String(pageId));
}

// ---- baselines ------------------------------------------------------------

export async function loadBaselines(pageId) {
  const rows = await queryPrefix(`bl:${keyPart(pageId)}:`);
  return Object.fromEntries(rows.map((r) => [r.value.lineId, r.value]));
}

export async function saveBaselines(pageId, records) {
  const items = Object.values(records).map((value) => ({
    key: `bl:${keyPart(pageId)}:${keyPart(value.lineId)}`,
    value,
  }));
  await batchSet(items);
}

export async function deleteBaselines(pageId, lineIds) {
  await batchDelete(lineIds.map((id) => `bl:${keyPart(pageId)}:${keyPart(id)}`));
}

// ---- ripple decisions -----------------------------------------------------

export async function getDecisions(pageId) {
  return (await kvs.get(`rp:${keyPart(pageId)}`)) || {};
}

export async function setDecision(pageId, key, status, accountId) {
  const decisions = await getDecisions(pageId);
  if (status === 'open') delete decisions[key];
  else decisions[key] = { status, by: accountId, at: new Date().toISOString() };
  await kvs.set(`rp:${keyPart(pageId)}`, decisions);
  return decisions;
}

// ---- decisions and Jira tasks ---------------------------------------------

export async function getDecision(pageId) {
  return kvs.get(`dc:${keyPart(pageId)}`);
}

export async function saveDecision(pageId, decision) {
  await kvs.set(`dc:${keyPart(pageId)}`, decision);
}

/** groupKey → { issueKey, fingerprint } */
export async function getTasks(pageId) {
  return (await kvs.get(`tk:${keyPart(pageId)}`)) || {};
}

export async function saveTasks(pageId, tasks) {
  await kvs.set(`tk:${keyPart(pageId)}`, tasks);
  const items = Object.entries(tasks).map(([groupKey, t]) => ({
    key: `ti:${keyPart(t.issueKey)}`, value: { pageId: String(pageId), groupKey },
  }));
  if (items.length) await batchSet(items);
}

export async function taskForIssue(issueKey) {
  return kvs.get(`ti:${keyPart(issueKey)}`);
}

// ---- analysis (chunked JSON) ----------------------------------------------

export async function saveAnalysis(pageId, analysis) {
  const json = JSON.stringify(analysis);
  const prefix = `an:${keyPart(pageId)}:`;
  const chunks = [];
  for (let i = 0; i < json.length; i += CHUNK_CHARS) chunks.push(json.slice(i, i + CHUNK_CHARS));
  const old = await kvs.get(`${prefix}meta`);
  await batchSet(chunks.map((value, n) => ({ key: `${prefix}${n}`, value })));
  await kvs.set(`${prefix}meta`, {
    chunks: chunks.length, version: analysis.version, analyzedAt: analysis.analyzedAt,
  });
  if (old && old.chunks > chunks.length) {
    await batchDelete(Array.from({ length: old.chunks - chunks.length }, (_, k) => `${prefix}${chunks.length + k}`));
  }
}

export async function loadAnalysisMeta(pageId) {
  return kvs.get(`an:${keyPart(pageId)}:meta`);
}

export async function loadAnalysis(pageId) {
  const prefix = `an:${keyPart(pageId)}:`;
  const meta = await kvs.get(`${prefix}meta`);
  if (!meta) return null;
  const parts = [];
  for (let n = 0; n < meta.chunks; n += 1) {
    parts.push(await kvs.get(`${prefix}${n}`));
  }
  if (parts.some((p) => typeof p !== 'string')) return null; // mid-write; caller re-analyses
  try {
    return JSON.parse(parts.join(''));
  } catch {
    return null;
  }
}
