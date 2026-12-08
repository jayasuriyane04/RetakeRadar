// Answers for the Rovo agent / MCP tools. Pure functions over a stored analysis:
// every fact comes from the deterministic analysis, cost and task code. The agent
// only phrases the result; it never decides what is stale or contradictory.
import { estimateDecision } from './cost.js';
import { planTasks, langName } from './tasks.js';
import { normalizeChapter } from './parser.js';

const STALE = new Set(['retake', 'new']);
const ASSET_NAMES = { audio: 'audio', dub: 'dub', sub: 'subtitle', quest: 'quest text' };
const MAX_ITEMS = 60;

export const ESTIMATE_NOTE = 'Costs are estimates: session fee per voice + rate per line × lines, per language, from the rates in RetakeRadar settings.';

export function assetLabel(asset) {
  return `${ASSET_NAMES[asset.type] || asset.type} (${langName(asset.lang)})`;
}

function cap(list) {
  return list.length > MAX_ITEMS ? { items: list.slice(0, MAX_ITEMS), truncated: list.length - MAX_ITEMS } : { items: list };
}

function money(cost) {
  const fmt = (n) => Math.round(n * 100) / 100;
  return {
    total: fmt(cost.total),
    byLanguage: Object.fromEntries(Object.entries(cost.byLanguage)
      .filter(([, v]) => v.total || v.voiceLines || v.textLines)
      .map(([lang, v]) => [langName(lang), { voices: v.voices, voiceLines: v.voiceLines, textLines: v.textLines, total: fmt(v.total) }])),
    missingRatesFor: cost.missingRates.map(langName),
  };
}

function contradictionView(c) {
  return {
    lineId: c.lineId,
    who: c.isQuest ? 'quest objective' : c.character,
    stillSays: c.text,
    oldTerm: c.from.name,
    newTerm: c.to ? c.to.name : null,
    changedIn: c.sources.length ? c.sources : ['an earlier edit'],
    status: c.status,
  };
}

/** Tasks (with Jira status) whose planned items touch any of the given lines. */
function tasksTouching(plannedGroups, tasks, lineIds) {
  const byGroup = new Map(tasks.map((t) => [t.groupKey, t]));
  return plannedGroups
    .filter((g) => g.items.some((i) => lineIds.has(i.lineId)))
    .map((g) => {
      const t = byGroup.get(g.groupKey);
      return {
        summary: g.summary,
        issueKey: t?.issueKey || null,
        status: t ? t.status : 'not created yet (keep the edit to create it)',
        done: t?.statusCategory === 'done',
      };
    });
}

/**
 * Is a chapter ready to ship? Ready = no stale assets, no open or confirmed
 * contradictions, no punctuation changes awaiting review, no removed lines.
 */
export function chapterReadiness({ analysis, settings, chapter, tasks = [], linked = [] }) {
  const ch = normalizeChapter(String(chapter ?? ''));
  const chapters = analysis.summary.chapters;
  if (!chapters.includes(ch)) {
    return { found: false, chapter: ch, message: `Chapter "${chapter}" is not in this script.`, chapters };
  }
  const lines = analysis.lines.filter((l) => l.chapter === ch);
  const stale = [];
  const review = [];
  const removed = [];
  for (const l of lines) {
    if (l.status === 'removed') { removed.push({ lineId: l.id, oldText: l.baselineText }); continue; }
    const staleAssets = l.assets.filter((a) => STALE.has(a.kind)).map(assetLabel);
    if (staleAssets.length) stale.push({ lineId: l.id, who: l.isQuest ? 'quest objective' : `${l.character}${l.actor ? ` (${l.actor})` : ''}`, newText: l.text, staleAssets });
    if (l.assets.some((a) => a.kind === 'review')) review.push({ lineId: l.id, text: l.text, reasons: [...new Set(l.assets.flatMap((a) => a.reasons || []))] });
  }
  const contradictions = analysis.ripple.candidates.filter((c) => c.chapter === ch && c.status !== 'dismissed');
  const open = contradictions.filter((c) => c.status === 'open');
  const confirmed = contradictions.filter((c) => c.status === 'confirmed');

  const lineIds = new Set([...lines.map((l) => l.id), ...contradictions.map((c) => c.lineId)]);
  const planned = planTasks({ lines: analysis.lines, candidates: analysis.ripple.candidates, settings, pageId: analysis.pageId, pageTitle: analysis.title });
  const retakeTasks = tasksTouching(planned, tasks, lineIds);
  const jira = linked
    .filter((i) => i.matchedLabels?.some((lab) => lab === `chapter-${ch}` || [...lineIds].some((id) => lab === `line-${id}`)))
    .map((i) => ({ key: i.key, summary: i.summary, status: i.status, due: i.dueDate ?? i.duedate ?? null, warning: i.warning }));

  const blockers = [];
  if (stale.length) blockers.push(`${stale.length} line(s) with stale recordings or text`);
  if (open.length) blockers.push(`${open.length} possible contradiction(s) not yet reviewed`);
  if (confirmed.length) blockers.push(`${confirmed.length} confirmed contradiction(s) waiting for a rewrite`);
  if (review.length) blockers.push(`${review.length} punctuation change(s) to review`);
  if (removed.length) blockers.push(`${removed.length} recorded line(s) removed from the script`);
  const overdue = jira.filter((i) => i.warning === 'overdue');
  if (overdue.length) blockers.push(`${overdue.length} linked Jira issue(s) overdue`);

  return {
    found: true,
    page: analysis.title,
    chapter: ch,
    ready: blockers.length === 0,
    blockers,
    staleLines: cap(stale),
    contradictions: { open: open.map(contradictionView), confirmed: confirmed.map(contradictionView) },
    toReview: cap(review),
    removedLines: removed,
    retakeTasks,
    linkedJiraWork: jira,
    checkedAt: analysis.analyzedAt,
  };
}

/** What did an edit break, and what does keeping vs reverting it cost? */
export function changeImpact({ analysis, settings, lineId }) {
  const changed = analysis.lines.filter((l) => l.status !== 'none');
  let lines = changed;
  if (lineId) {
    const id = String(lineId).trim().toUpperCase();
    lines = changed.filter((l) => l.id.toUpperCase() === id);
    if (!lines.length) {
      return {
        found: false,
        message: `Line ${lineId} has not changed since it was recorded (or is not in this script).`,
        changedLines: changed.map((l) => l.id),
      };
    }
  }
  const ids = new Set(lines.map((l) => l.id));
  const ripple = analysis.ripple.candidates.filter((c) => c.status !== 'dismissed' && (!lineId || c.sources.some((s) => ids.has(s)) || ids.has(c.lineId)));
  const cost = estimateDecision({ lines, candidates: ripple, settings });

  return {
    found: true,
    page: analysis.title,
    changes: cap(lines.map((l) => ({
      lineId: l.id,
      chapter: l.chapter,
      who: l.isQuest ? 'quest objective' : `${l.character}${l.actor ? ` (${l.actor})` : ''}`,
      change: l.status,
      oldText: l.baselineText,
      newText: l.text,
      staleAssets: l.assets.filter((a) => STALE.has(a.kind)).map(assetLabel),
      toReview: l.assets.filter((a) => a.kind === 'review').map(assetLabel),
    }))),
    possibleContradictions: ripple.map(contradictionView),
    keepTheEdit: { ...money(cost.keep), lines: cost.keep.lines },
    revertTheEdit: { ...money(cost.revert), lines: cost.revert.lines },
    currency: cost.currency,
    estimateNote: ESTIMATE_NOTE,
    unreviewedContradictions: ripple.filter((c) => c.status === 'open').length,
  };
}

/** Lines to record per actor (source audio) and per language (dubs, subtitles, quest text). */
export function recordingPlan({ analysis, settings, actor, language, tasks = [] }) {
  const groups = planTasks({ lines: analysis.lines, candidates: analysis.ripple.candidates, settings, pageId: analysis.pageId, pageTitle: analysis.title });
  const wantActor = actor ? String(actor).trim().toLowerCase() : null;
  const wantLang = language ? String(language).trim().toLowerCase() : null;
  const langMatches = (code) => !wantLang || code.toLowerCase() === wantLang || langName(code).toLowerCase() === wantLang;
  const byGroup = new Map(tasks.map((t) => [t.groupKey, t]));

  const sessions = groups
    .filter((g) => (g.kind === 'actor'
      ? (!wantActor || g.actor.toLowerCase().includes(wantActor)) && langMatches(settings.primary)
      : !wantActor && langMatches(g.lang)))
    .map((g) => {
      // Price exactly this session's assets with the shared cost code.
      const people = new Map([
        ...analysis.ripple.candidates.map((c) => [c.lineId, c]),
        ...analysis.lines.map((l) => [l.id, l]),
      ]);
      const priced = g.items.map((i) => ({
        id: i.lineId,
        status: 'retake',
        text: i.newText ?? '',
        actor: people.get(i.lineId)?.actor || '',
        character: i.character,
        assets: i.assetKeys.map((key) => ({ key, kind: 'retake' })),
      }));
      const cost = estimateDecision({ lines: priced, settings });
      const t = byGroup.get(g.groupKey);
      return {
        session: g.kind === 'actor' ? `Voice session: ${g.actor}` : g.lang === settings.primary ? `${langName(g.lang)} subtitles and text` : `${langName(g.lang)} dubs, subtitles and text`,
        jiraTask: t ? { key: t.issueKey, status: t.status } : null,
        lines: cap(g.items.map((i) => ({
          lineId: i.lineId,
          character: i.character,
          record: i.reason === 'contradiction' ? null : i.newText,
          note: i.reason === 'contradiction' ? i.note : i.reason === 'new' ? 'new line' : `was: "${i.oldText}"`,
          assets: i.assetKeys,
        }))),
        estimate: money(cost.keep).total,
      };
    });

  const filter = [actor && `actor "${actor}"`, language && `language "${language}"`].filter(Boolean).join(' and ');
  return {
    page: analysis.title,
    sessions,
    message: sessions.length ? null : `Nothing to record${filter ? ` for ${filter}` : ''}: every asset matches the script.`,
    allActorsInScript: analysis.summary.actors,
    allLanguages: analysis.summary.languages.map(langName),
    currency: settings.currency || 'USD',
    estimateNote: ESTIMATE_NOTE,
    rewritesPending: sessions.some((s) => s.lines.items.some((l) => l.record === null))
      ? 'Some lines are confirmed contradictions: the writer must rewrite them before they can be recorded.'
      : null,
  };
}
