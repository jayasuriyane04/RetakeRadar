// Forge KVS persistence. Keys are prefix-structured so one page's data can be
// listed with a beginsWith query:
//   settings                    project settings
//   pages                       tracked script pages
//   bp:<page>:<write>:<n>       baselines (recorded text per line and asset), packed
//                               into a few chunks; see core/pack.js
//   bl:<page>:<line>            legacy per-line baselines, migrated on next save
//   rp:<page>                   remembered ripple decisions
//   an:<page>:meta / :<n>       last analysis, chunked to stay under value limits
import { kvs, WhereConditions } from '@forge/kvs';
import { packBaselines, unpackBaselines } from '../core/pack.js';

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
    ...(await queryPrefix(`bp:${keyPart(pageId)}:`)).map((r) => r.key),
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

/**
 * Group stored chunks by write id and keep the newest complete write. Each save
 * goes to fresh keys and removes the previous write afterwards, so a reader in
 * the middle of a save still finds the previous complete set.
 */
export function newestCompleteWrite(rows) {
  const writes = new Map();
  for (const r of rows) {
    const w = r.value?.w;
    if (!writes.has(w)) writes.set(w, []);
    writes.get(w).push(r);
  }
  const complete = [...writes.entries()]
    .filter(([, rs]) => rs.length === rs[0].value?.c)
    .sort(([a], [b]) => b - a);
  return complete.length ? complete[0][1] : null;
}

export async function loadBaselines(pageId) {
  const rows = await queryPrefix(`bp:${keyPart(pageId)}:`);
  const write = newestCompleteWrite(rows);
  if (write) return unpackBaselines(write.map((r) => r.value));
  const legacy = await queryPrefix(`bl:${keyPart(pageId)}:`);
  return Object.fromEntries(legacy.map((r) => [r.value.lineId, r.value]));
}

/** Store the complete set of baselines for a page, replacing what was there. */
export async function replaceBaselines(pageId, records) {
  const prefix = `bp:${keyPart(pageId)}:`;
  const previous = [
    ...(await queryPrefix(prefix)).map((r) => r.key),
    ...(await queryPrefix(`bl:${keyPart(pageId)}:`)).map((r) => r.key),
  ];
  const w = Date.now();
  const chunks = packBaselines(records, CHUNK_CHARS);
  await batchSet(chunks.map((chunk, n) => ({
    key: `${prefix}${w.toString(36)}:${n}`, value: { ...chunk, w, c: chunks.length },
  })));
  const written = new Set(chunks.map((_, n) => `${prefix}${w.toString(36)}:${n}`));
  await batchDelete(previous.filter((k) => !written.has(k)));
}

/** Add or update some lines' baselines, keeping the rest. */
export async function saveBaselines(pageId, records) {
  await replaceBaselines(pageId, { ...(await loadBaselines(pageId)), ...records });
}

export async function deleteBaselines(pageId, lineIds) {
  const all = await loadBaselines(pageId);
  for (const id of lineIds) delete all[id];
  await replaceBaselines(pageId, all);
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

// ---- per-page lock ----------------------------------------------------------

/**
 * Run fn while holding a short lock on the page, so two people (or a double click)
 * cannot run Keep / Revert / Mark as recorded on the same page at once and, for
 * example, create the same Jira task twice. FAIL_IF_EXISTS makes taking it atomic;
 * the TTL frees it if a function times out.
 */
export async function withPageLock(pageId, fn) {
  const key = `lk:${keyPart(pageId)}`;
  try {
    await kvs.set(key, { at: Date.now() }, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 2, unit: 'MINUTES' } });
  } catch (e) {
    const status = e?.responseDetails?.status;
    if (status === 409 || status === 412 || /EXIST|CONFLICT|PRECONDITION/i.test(String(e?.code || ''))) {
      console.warn('RetakeRadar: page busy', pageId, status, e?.code);
      const busy = new Error('Someone else is updating this page in RetakeRadar right now. Try again in a moment.');
      busy.userFacing = true;
      throw busy;
    }
    throw e;
  }
  try {
    return await fn();
  } finally {
    await kvs.delete(key).catch(() => {});
  }
}
