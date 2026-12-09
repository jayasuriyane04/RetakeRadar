import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Badge, Box, Button, ButtonGroup, DynamicTable, EmptyState, Heading, Inline, Label, Link,
  List, ListItem, SectionMessage, Select, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text, Textfield,
  xcss,
} from '@forge/react';
import { call } from './api';
import { DiffText, KindLozenge, RippleLozenge, assetSummary } from './components';
import { DecisionPanel } from './decision';
import { SampleLoader, SettingsPanel } from './settings';

const ALL = { label: 'All', value: '' };
const filterBox = xcss({ minWidth: '160px' });
const pickerBox = xcss({ minWidth: '360px' });
const toOptions = (values, label = (v) => v) => [ALL, ...values.map((v) => ({ label: label(v), value: v }))];
const when = (iso) => (iso ? new Date(iso).toLocaleString() : '—');

function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <SectionMessage appearance="error" title="That didn't work">
      <Text>{error.message || String(error)}</Text>
      {error.issues?.length > 0 && (
        <List type="unordered">
          {error.issues.slice(0, 5).map((i, n) => <ListItem key={n}><Text>{i.message}</Text></ListItem>)}
        </List>
      )}
      {onRetry && <Button onClick={onRetry}>Try again</Button>}
    </SectionMessage>
  );
}

function TrackPageForm({ onTracked, onCancel }) {
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const analysis = await call('trackPage', { pageRef: ref });
      setRef('');
      onTracked(analysis.pageId);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack space="space.100">
      <Label labelFor="page-ref">Script page URL or ID</Label>
      <Inline space="space.100" alignBlock="center">
        <Textfield id="page-ref" value={ref} placeholder="https://…/wiki/spaces/GAME/pages/123456/Chapter+2" onChange={(e) => setRef(e.target.value)} />
        <Button appearance="primary" isDisabled={busy || !ref.trim()} onClick={submit}>
          {busy ? 'Reading page…' : 'Track page'}
        </Button>
        {onCancel && <Button appearance="subtle" onClick={onCancel}>Cancel</Button>}
      </Inline>
      <Text size="small" color="color.text.subtlest">The current text is taken as already recorded. Later edits are compared with it.</Text>
      <ErrorBox error={error} />
    </Stack>
  );
}

function Summary({ analysis }) {
  const s = analysis.summary;
  const items = [
    { n: s.assets.retake, label: (n) => (n === 1 ? 'asset needs a retake' : 'assets need a retake'), appearance: 'removed' },
    { n: s.ripple.open, label: (n) => (n === 1 ? 'possible contradiction' : 'possible contradictions'), appearance: 'important' },
    { n: s.assets.review, label: () => 'to review', appearance: 'primary' },
    { n: s.assets.new, label: () => 'not recorded', appearance: 'default' },
    { n: s.assets.removed, label: () => 'removed', appearance: 'default' },
  ].filter((i) => i.n > 0);
  return (
    <Inline space="space.300" shouldWrap alignBlock="center">
      {items.map((i) => (
        <Inline key={i.label(2)} space="space.075" alignBlock="center">
          <Badge appearance={i.appearance}>{i.n}</Badge>
          <Text>{i.label(i.n)}</Text>
        </Inline>
      ))}
    </Inline>
  );
}

function Issues({ issues }) {
  if (!issues?.length) return null;
  const errors = issues.filter((i) => i.level === 'error');
  return (
    <SectionMessage appearance={errors.length ? 'error' : 'warning'} title={`${issues.length} problem${issues.length > 1 ? 's' : ''} in the script tables`}>
      <List type="unordered">
        {issues.slice(0, 8).map((i, n) => <ListItem key={n}><Text>{i.message}</Text></ListItem>)}
      </List>
      {issues.length > 8 && <Text>…and {issues.length - 8} more.</Text>}
    </SectionMessage>
  );
}

function ChangesTable({ lines, busy, onMark }) {
  const head = {
    cells: [
      { key: 'line', content: 'Line', isSortable: true },
      { key: 'ch', content: 'Ch.', isSortable: true },
      { key: 'who', content: 'Character / actor' },
      { key: 'status', content: 'Change', isSortable: true },
      { key: 'diff', content: 'What changed' },
      { key: 'assets', content: 'Stale assets' },
      { key: 'act', content: '' },
    ],
  };
  const rows = lines.map((l) => ({
    key: `row-${l.id}`,
    cells: [
      { key: l.id, content: l.id },
      { key: `${l.chapter}-${l.id}`, content: l.chapter },
      { key: 'who', content: l.isQuest ? 'Quest objective' : `${l.character}${l.actor ? ` · ${l.actor}` : ''}` },
      { key: l.status, content: <KindLozenge kind={l.status} /> },
      { key: 'diff', content: <DiffText diff={l.diff} fallback={l.text} /> },
      { key: 'assets', content: assetSummary(l.assets, ['retake', 'review', 'new', 'removed']) },
      { key: 'act', content: <Button spacing="compact" isDisabled={busy} onClick={() => onMark([l.id])}>Mark as recorded</Button> },
    ],
  }));
  return (
    <DynamicTable
      head={head}
      rows={rows}
      rowsPerPage={20}
      emptyView={<EmptyState header="Nothing to redo" description="No changed lines match these filters." />}
    />
  );
}

function RippleTable({ candidates, busy, canEdit, onSet }) {
  const head = {
    cells: [
      { key: 'line', content: 'Line', isSortable: true },
      { key: 'who', content: 'Where' },
      { key: 'text', content: 'Still says' },
      { key: 'change', content: 'Changed elsewhere' },
      { key: 'status', content: 'Status' },
      { key: 'act', content: '' },
    ],
  };
  const rows = candidates.map((c) => ({
    key: `rp-${c.key}`,
    cells: [
      { key: c.lineId, content: c.lineId },
      { key: 'who', content: c.isQuest ? `Ch. ${c.chapter} · quest objective` : `Ch. ${c.chapter} · ${c.character}` },
      { key: 'text', content: c.text },
      { key: 'change', content: `${c.from.name} → ${c.to ? c.to.name : '(removed)'} in ${c.sources.length ? c.sources.join(', ') : 'an earlier edit'}` },
      { key: c.status, content: <RippleLozenge status={c.status} /> },
      {
        key: 'act',
        content: !canEdit ? '' : c.status === 'open' ? (
          <ButtonGroup label="Decide">
            <Button spacing="compact" isDisabled={busy} onClick={() => onSet(c.key, 'confirmed')}>Confirm</Button>
            <Button spacing="compact" appearance="subtle" isDisabled={busy} onClick={() => onSet(c.key, 'dismissed')}>Dismiss</Button>
          </ButtonGroup>
        ) : (
          <Button spacing="compact" appearance="subtle" isDisabled={busy} onClick={() => onSet(c.key, 'open')}>Undo</Button>
        ),
      },
    ],
  }));
  return (
    <Stack space="space.100">
      <Text size="small" color="color.text.subtlest">
        These lines in the same chapter still use a term that was replaced elsewhere. Confirm the ones that need rewriting; RetakeRadar never edits the script itself.
      </Text>
      <DynamicTable
        head={head}
        rows={rows}
        rowsPerPage={20}
        emptyView={<EmptyState header="No possible contradictions" description="No glossary term was replaced in a way that conflicts with other lines in its chapter." />}
      />
    </Stack>
  );
}

function PageView({ pageId, onUntracked }) {
  const [analysis, setAnalysis] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState({ chapter: '', lang: '', actor: '' });
  const [decision, setDecision] = useState({ view: null, loading: false, error: null });

  const loadDecision = useCallback(async () => {
    setDecision((d) => ({ ...d, loading: true, error: null }));
    try {
      setDecision({ view: await call('getDecision', { pageId }), loading: false, error: null });
    } catch (e) {
      setDecision((d) => ({ ...d, loading: false, error: e }));
    }
  }, [pageId]);

  const run = useCallback(async (name, payload = {}) => {
    setBusy(true);
    setError(null);
    try {
      setAnalysis(await call(name, { pageId, ...payload }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }, [pageId]);

  useEffect(() => {
    setAnalysis(null);
    run('getAnalysis');
  }, [pageId, run]);

  const analysedAt = analysis?.analyzedAt;
  useEffect(() => {
    if (analysedAt) loadDecision();
  }, [analysedAt, loadDecision]);

  const lines = useMemo(() => (analysis?.lines || []).filter((l) => (
    (!filters.chapter || l.chapter === filters.chapter)
    && (!filters.actor || l.actor === filters.actor)
    && (!filters.lang || l.assets.some((a) => a.lang === filters.lang && a.kind !== 'none'))
  )), [analysis, filters]);

  const candidates = useMemo(() => (analysis?.ripple?.candidates || []).filter((c) => (
    !filters.chapter || c.chapter === filters.chapter
  )), [analysis, filters]);

  if (!analysis) {
    return error ? <ErrorBox error={error} onRetry={() => run('getAnalysis')} /> : <Spinner label="Analysing script" />;
  }

  const s = analysis.summary;
  const hasDetails = (analysis.lines || []).length > 0 || (analysis.ripple?.candidates || []).length > 0;
  // Story decisions need edit rights on the page; unknown until the decision view loads.
  const canEdit = decision.view?.canEdit === true;
  const untrack = async () => {
    setBusy(true);
    try {
      await call('untrackPage', { pageId });
      onUntracked();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Stack space="space.050">
          <Heading size="medium">{analysis.title}</Heading>
          <Text size="small" color="color.text.subtlest">
            Version {analysis.version} · {s.totalLines} lines · checked {when(analysis.analyzedAt)}
          </Text>
        </Stack>
        <Inline space="space.150" alignBlock="center">
          {analysis.webui && <Link href={`/wiki${analysis.webui}`} openNewTab>Open page</Link>}
          <ButtonGroup label="Page actions">
            <Button isDisabled={busy} onClick={() => run('rescan')}>{busy ? 'Working…' : 'Re-scan'}</Button>
            {s.needsAction && <Button isDisabled={busy} onClick={() => run('markRecorded')}>Mark all as recorded</Button>}
            {canEdit && <Button appearance="subtle" isDisabled={busy} onClick={untrack}>Stop tracking</Button>}
          </ButtonGroup>
        </Inline>
      </Inline>
      <ErrorBox error={error} />
      {decision.view && !canEdit && (
        <SectionMessage appearance="information" title="View only">
          <Text>You can mark lines as recorded. Story decisions, keep and revert need edit permission on this script page.</Text>
        </SectionMessage>
      )}
      <Issues issues={analysis.issues} />
      {s.needsAction ? <Summary analysis={analysis} /> : (
        <SectionMessage appearance="success" title="Everything is up to date">
          <Text>Every recorded asset matches the script and no contradictions are open.</Text>
        </SectionMessage>
      )}
      <DecisionPanel
        pageId={pageId}
        analysis={analysis}
        view={decision.view}
        loading={decision.loading}
        error={decision.error}
        onChanged={(view) => { setDecision({ view, loading: false, error: null }); run('getAnalysis'); }}
      />
      {hasDetails && (
        <Stack space="space.150">
          <Inline spread="space-between" alignBlock="end" shouldWrap>
            <Heading size="small">Lines</Heading>
            <Inline space="space.150" shouldWrap>
              <Box xcss={filterBox}>
                <Label labelFor="f-chapter">Chapter</Label>
                <Select inputId="f-chapter" options={toOptions(s.chapters, (c) => `Chapter ${c}`)} placeholder="All" onChange={(o) => setFilters({ ...filters, chapter: o?.value || '' })} />
              </Box>
              <Box xcss={filterBox}>
                <Label labelFor="f-lang">Language</Label>
                <Select inputId="f-lang" options={toOptions(s.languages)} placeholder="All" onChange={(o) => setFilters({ ...filters, lang: o?.value || '' })} />
              </Box>
              <Box xcss={filterBox}>
                <Label labelFor="f-actor">Actor</Label>
                <Select inputId="f-actor" options={toOptions(s.actors)} placeholder="All" onChange={(o) => setFilters({ ...filters, actor: o?.value || '' })} />
              </Box>
            </Inline>
          </Inline>
          <Tabs id="page-tabs">
            <TabList>
              <Tab>{`What changed (${lines.length})`}</Tab>
              <Tab>{`Possible contradictions (${candidates.filter((c) => c.status === 'open').length})`}</Tab>
            </TabList>
            <TabPanel>
              <Box paddingBlock="space.200">
                <ChangesTable lines={lines} busy={busy} onMark={(lineIds) => run('markRecorded', { lineIds })} />
              </Box>
            </TabPanel>
            <TabPanel>
              <Box paddingBlock="space.200">
                <RippleTable candidates={candidates} busy={busy} canEdit={canEdit} onSet={(key, status) => run('setRippleStatus', { key, status })} />
              </Box>
            </TabPanel>
          </Tabs>
        </Stack>
      )}
    </Stack>
  );
}

const App = () => {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [tab, setTab] = useState(0);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async (select) => {
    setError(null);
    try {
      const data = await call('getOverview');
      setOverview(data);
      setSelected((prev) => select ?? (data.pages.some((p) => p.pageId === prev) ? prev : data.pages[0]?.pageId ?? null));
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (error && !overview) return <ErrorBox error={error} onRetry={() => load()} />;
  if (!overview) return <Spinner label="Loading RetakeRadar" />;

  const pages = overview.pages;
  const pageOptions = pages.map((p) => ({ label: p.title, value: p.pageId }));

  return (
    <Stack space="space.300">
      <Stack space="space.050">
        <Heading size="large">RetakeRadar</Heading>
        <Text>What a script change breaks before it ships: stale audio, dubs and subtitles, and lines that may now contradict it.</Text>
      </Stack>
      <Tabs id="main-tabs" selected={tab} onChange={setTab}>
        <TabList>
          <Tab>Script pages</Tab>
          <Tab>Settings</Tab>
        </TabList>
        <TabPanel>
          <Box paddingBlock="space.200">
            {pages.length === 0 ? (
              <Stack space="space.200">
                <EmptyState
                  header="No script pages tracked yet"
                  description="Track a Confluence page with a Lines table (Line ID | Chapter | Character | Actor | Text | Terms) and a Glossary table (Term ID | Type | Name | Aliases)."
                />
                <TrackPageForm onTracked={(id) => load(id)} />
                <SampleLoader defaultProjectKey={overview.settings.jiraProjectKey} onLoaded={(id) => { setTab(0); load(id); }} />
              </Stack>
            ) : (
              <Stack space="space.300">
                <Inline space="space.150" alignBlock="end" shouldWrap>
                  {pages.length > 1 && (
                    <Box xcss={pickerBox}>
                      <Label labelFor="page-pick">Script page</Label>
                      <Select
                        inputId="page-pick"
                        options={pageOptions}
                        value={pageOptions.find((o) => o.value === selected)}
                        onChange={(o) => setSelected(o?.value || null)}
                      />
                    </Box>
                  )}
                  {!adding && <Button appearance="subtle" iconBefore="add" onClick={() => setAdding(true)}>Track another page</Button>}
                </Inline>
                {adding && <TrackPageForm onTracked={(id) => { setAdding(false); load(id); }} onCancel={() => setAdding(false)} />}
                {selected && <PageView key={selected} pageId={selected} onUntracked={() => load()} />}
              </Stack>
            )}
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200">
            <Stack space="space.400">
              <SettingsPanel settings={overview.settings} onSaved={(next) => setOverview({ ...overview, settings: next })} />
              <SampleLoader defaultProjectKey={overview.settings.jiraProjectKey} onLoaded={(id) => { setTab(0); load(id); }} />
            </Stack>
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
