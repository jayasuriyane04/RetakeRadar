import React from 'react';
import { Inline, Lozenge, Text } from '@forge/react';

export const KIND_LABEL = {
  retake: 'Retake',
  review: 'Review',
  new: 'Not recorded',
  removed: 'Removed',
  none: 'Up to date',
};

const KIND_APPEARANCE = {
  retake: 'removed',
  review: 'moved',
  new: 'new',
  removed: 'default',
  none: 'success',
};

export const ASSET_LABEL = { audio: 'Audio', dub: 'Dub', sub: 'Subtitle', quest: 'Quest text' };

export function KindLozenge({ kind }) {
  return <Lozenge appearance={KIND_APPEARANCE[kind] || 'default'}>{KIND_LABEL[kind] || kind}</Lozenge>;
}

export function RippleLozenge({ status }) {
  if (status === 'confirmed') return <Lozenge appearance="removed">Confirmed</Lozenge>;
  if (status === 'dismissed') return <Lozenge appearance="default">Dismissed</Lozenge>;
  return <Lozenge appearance="moved">Needs a look</Lozenge>;
}

// Flex layout can swallow edge spaces, so keep them as non-breaking spaces.
const keepSpaces = (s) => s.replace(/^ +| +$/g, (m) => ' '.repeat(m.length));

/** Word-level diff: deletions struck through, additions bold. */
export function DiffText({ diff, fallback }) {
  if (!diff || diff.length === 0) return <Text>{fallback || ''}</Text>;
  return (
    <Inline space="space.0" shouldWrap>
      {diff.map((part, i) => {
        const text = keepSpaces(part.text);
        if (part.type === 'del') return <Text key={i} as="strike" color="color.text.danger">{text}</Text>;
        if (part.type === 'add') return <Text key={i} as="strong" color="color.text.success">{text}</Text>;
        return <Text key={i} as="span">{text}</Text>;
      })}
    </Inline>
  );
}

/** Compact asset summary, e.g. "Audio en · Dub fr · Subtitle en, fr". */
export function assetSummary(assets, kinds) {
  const byType = {};
  for (const a of assets) {
    if (!kinds.includes(a.kind)) continue;
    (byType[a.type] = byType[a.type] || []).push(a.lang);
  }
  return Object.entries(byType)
    .map(([type, langs]) => `${ASSET_LABEL[type] || type} ${langs.join(', ')}`)
    .join(' · ');
}
