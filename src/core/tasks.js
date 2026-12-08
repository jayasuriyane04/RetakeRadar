// Turn a "keep the edit" decision into assigned work: one task per actor per script
// page (English audio), plus one per language for dubs, subtitles and quest text.
import { assetKeysFor, splitAssetKey } from './analyze.js';

const STALE = new Set(['retake', 'new']);
const LANG_NAMES = {
  en: 'English', fr: 'French', de: 'German', es: 'Spanish', it: 'Italian', ja: 'Japanese', ko: 'Korean',
  pt: 'Portuguese', 'pt-BR': 'Brazilian Portuguese', ru: 'Russian', pl: 'Polish', zh: 'Chinese', ar: 'Arabic', tr: 'Turkish',
};
export const langName = (code) => LANG_NAMES[code] || code;

/** Small stable hash (FNV-1a) for keys and change detection. */
export function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function slug(text) {
  const base = String(text).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `${base || 'x'}-${hash(String(text)).slice(0, 6)}`;
}

export function pageLabel(pageId) {
  return `rr-page-${pageId}`;
}

export function groupLabel(groupKey) {
  return `rr-g-${slug(groupKey)}`;
}

function addItem(groups, groupKey, meta, item, assetKey) {
  const g = groups.get(groupKey) || { groupKey, ...meta, items: new Map() };
  groups.set(groupKey, g);
  const existing = g.items.get(item.lineId);
  if (existing) {
    if (assetKey && !existing.assetKeys.includes(assetKey)) existing.assetKeys.push(assetKey);
  } else {
    g.items.set(item.lineId, { ...item, assetKeys: assetKey ? [assetKey] : [] });
  }
}

/**
 * @returns {Array<{groupKey, kind, actor?, lang?, summary, items:Array, labels:string[], fingerprint}>}
 */
export function planTasks({ lines, candidates = [], settings, pageId, pageTitle }) {
  const { languages, primary } = settings;
  const groups = new Map();
  const actorMeta = (actor) => ({ kind: 'actor', actor, summary: `Retakes: ${actor} — ${pageTitle}` });
  const langMeta = (lang) => ({
    kind: 'lang', lang,
    summary: lang === primary
      ? `Text updates (${langName(lang)}) — ${pageTitle}`
      : `Dub and subtitle updates (${langName(lang)}) — ${pageTitle}`,
  });

  for (const line of lines) {
    if (line.text === null) continue; // removed lines: nothing to record
    for (const asset of line.assets) {
      if (!STALE.has(asset.kind)) continue;
      const item = {
        lineId: line.id, character: line.character, oldText: line.baselineText, newText: line.text,
        reason: asset.kind === 'new' ? 'new' : 'edited',
      };
      if (asset.type === 'audio') addItem(groups, `actor:${line.actor}`, actorMeta(line.actor), item, asset.key);
      else addItem(groups, `lang:${asset.lang}`, langMeta(asset.lang), item, asset.key);
    }
  }

  for (const c of candidates) {
    if (c.status !== 'confirmed') continue;
    const item = {
      lineId: c.lineId, character: c.character, oldText: c.text, newText: null, reason: 'contradiction',
      note: `Still says "${c.from.name}"; changed to ${c.to ? `"${c.to.name}"` : 'something else'} in ${c.sources.length ? c.sources.join(', ') : 'an earlier edit'}. Rewrite pending.`,
    };
    for (const key of assetKeysFor({ actor: c.actor, isQuest: c.isQuest }, languages, primary)) {
      const { type, lang } = splitAssetKey(key);
      if (type === 'audio') addItem(groups, `actor:${c.actor}`, actorMeta(c.actor), item, key);
      else addItem(groups, `lang:${lang}`, langMeta(lang), item, key);
    }
  }

  return [...groups.values()]
    .map((g) => {
      const items = [...g.items.values()].sort((a, b) => a.lineId.localeCompare(b.lineId, undefined, { numeric: true }));
      return {
        groupKey: g.groupKey,
        kind: g.kind,
        actor: g.actor,
        lang: g.lang,
        summary: g.summary.slice(0, 250),
        items,
        labels: ['retakeradar', pageLabel(pageId), groupLabel(g.groupKey)],
        fingerprint: hash(JSON.stringify([g.summary, items])),
      };
    })
    .sort((a, b) => (a.kind === b.kind ? a.groupKey.localeCompare(b.groupKey) : a.kind === 'actor' ? -1 : 1));
}

// ---- Atlassian Document Format for the task description ---------------------

const text = (t, marks) => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });
const para = (...content) => ({ type: 'paragraph', content: content.filter((c) => c.text) });

export function taskDescription(group, { pageTitle, pageUrl }) {
  const intro = group.kind === 'actor'
    ? `Lines for ${group.actor} that changed after recording in "${pageTitle}".`
    : `${langName(group.lang)} assets made from text that has since changed in "${pageTitle}".`;
  const items = group.items.map((it) => {
    const lines = [para(text(`${it.lineId} · ${it.character}`, [{ type: 'strong' }]), text(`  (${it.assetKeys.join(', ')})`))];
    if (it.reason === 'contradiction') {
      lines.push(para(text(`Was: ${it.oldText}`)), para(text(it.note, [{ type: 'em' }])));
    } else if (it.reason === 'new') {
      lines.push(para(text(`Text: ${it.newText}`)), para(text('Not recorded yet.', [{ type: 'em' }])));
    } else {
      lines.push(para(text(`Old: ${it.oldText ?? '—'}`)), para(text(`New: ${it.newText}`)));
    }
    return { type: 'listItem', content: lines };
  });
  const content = [
    para(text(intro)),
    { type: 'bulletList', content: items },
    para(text('Created by RetakeRadar. When done, use "Mark as recorded" in the RetakeRadar panel on this issue.', [{ type: 'em' }])),
  ];
  if (pageUrl) {
    content.splice(1, 0, para(text('Script page', [{ type: 'link', attrs: { href: pageUrl } }])));
  }
  return { type: 'doc', version: 1, content };
}
