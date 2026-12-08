// Compact storage format for baselines (recorded text per line and asset).
// One page's baselines are split into independent chunks of at most `maxChars`
// JSON characters. Inside a chunk each distinct text and each distinct
// "by|at" stamp is stored once; assets refer to them by index.
//
// Record shape in memory (unchanged):
//   { lineId, chapter, character, actor, isQuest, assets: { [assetKey]: { text, by, at } } }

export const PACK_VERSION = 2;

function newChunk() {
  return { v: PACK_VERSION, t: [], m: [], l: [] };
}

/** @returns {Array<object>} chunks, each JSON-serialisable and under maxChars */
export function packBaselines(records, maxChars = 150_000) {
  const chunks = [];
  let chunk = newChunk();
  let tIdx = new Map();
  let mIdx = new Map();
  let size = 40;

  const ids = Object.keys(records).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (const id of ids) {
    const r = records[id];
    // Measure this line on its own first, so a chunk never overflows.
    const assets = Object.entries(r.assets || {});
    const newTexts = [];
    const newMetas = [];
    const refs = {};
    const localT = new Map();
    const localM = new Map();
    for (const [key, a] of assets) {
      const text = a.text ?? '';
      const meta = `${a.by ?? ''}|${a.at ?? ''}`;
      let ti = tIdx.get(text) ?? localT.get(text);
      if (ti === undefined) { ti = chunk.t.length + newTexts.length; localT.set(text, ti); newTexts.push(text); }
      let mi = mIdx.get(meta) ?? localM.get(meta);
      if (mi === undefined) { mi = chunk.m.length + newMetas.length; localM.set(meta, mi); newMetas.push(meta); }
      refs[key] = [ti, mi];
    }
    const line = [r.lineId, r.chapter ?? '', r.character ?? '', r.actor ?? '', r.isQuest ? 1 : 0, refs];
    const cost = JSON.stringify(line).length + JSON.stringify(newTexts).length + JSON.stringify(newMetas).length + 3;

    if (chunk.l.length && size + cost > maxChars) {
      chunks.push(chunk);
      chunk = newChunk();
      tIdx = new Map();
      mIdx = new Map();
      size = 40;
      // Re-index this line against the fresh chunk.
      const again = packBaselines({ [id]: r }, Infinity)[0];
      chunk.t.push(...again.t);
      chunk.m.push(...again.m);
      chunk.l.push(...again.l);
      again.t.forEach((t, i) => tIdx.set(t, i));
      again.m.forEach((m, i) => mIdx.set(m, i));
      size += JSON.stringify(again).length;
      continue;
    }
    newTexts.forEach((t) => { tIdx.set(t, chunk.t.length); chunk.t.push(t); });
    newMetas.forEach((m) => { mIdx.set(m, chunk.m.length); chunk.m.push(m); });
    chunk.l.push(line);
    size += cost;
  }
  if (chunk.l.length) chunks.push(chunk);
  return chunks;
}

export function unpackBaselines(chunks) {
  const out = {};
  for (const c of chunks || []) {
    if (!c || c.v !== PACK_VERSION) continue;
    for (const [lineId, chapter, character, actor, isQuest, refs] of c.l) {
      const assets = {};
      for (const [key, [ti, mi]] of Object.entries(refs)) {
        const meta = c.m[mi] ?? '|';
        const cut = meta.indexOf('|');
        assets[key] = { text: c.t[ti], by: meta.slice(0, cut) || undefined, at: meta.slice(cut + 1) || undefined };
      }
      out[lineId] = { lineId, chapter, character, actor, isQuest: Boolean(isQuest), assets };
    }
  }
  return out;
}
