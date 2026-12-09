import React, { useState } from 'react';
import {
  Box, Button, DynamicTable, Heading, Inline, Link, List, ListItem, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader,
  ModalTitle, ModalTransition, SectionMessage, Spinner, Stack, Text,
 xcss,
} from '@forge/react';
import { call } from './api';

const style0 = xcss({ borderRadius: 'border.radius', minWidth: '320px' });

const fmt = (n, currency) => {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
  } catch {
    return `${currency} ${Math.round(n)}`;
  }
};

const WARNING = {
  done: { appearance: 'removed', label: 'Already done — made from old text?' },
  overdue: { appearance: 'removed', label: 'Overdue' },
  'due-soon': { appearance: 'moved', label: 'Due soon' },
};

function CostTable({ side, currency, languages }) {
  const head = {
    cells: [
      { key: 'lang', content: 'Language' },
      { key: 'voices', content: 'Voices' },
      { key: 'vl', content: 'Voice lines' },
      { key: 'tl', content: 'Text lines' },
      { key: 'total', content: 'Estimate' },
    ],
  };
  const rows = languages
    .filter((l) => side.byLanguage[l] && (side.byLanguage[l].voiceLines || side.byLanguage[l].textLines))
    .map((l) => {
      const b = side.byLanguage[l];
      return {
        key: `c-${l}`,
        cells: [
          { key: 'lang', content: l },
          { key: 'voices', content: b.voices.join(', ') || '—' },
          { key: 'vl', content: String(b.voiceLines) },
          { key: 'tl', content: String(b.textLines) },
          { key: 'total', content: fmt(b.total, currency) },
        ],
      };
    });
  if (!rows.length) return <Text color="color.text.subtlest">Nothing to redo.</Text>;
  return <DynamicTable head={head} rows={rows} />;
}

function LinkedWork({ linked }) {
  if (!linked.length) {
    return <Text color="color.text.subtlest">No linked issues. Label Jira issues line-…, chapter-… or term-… to show them here.</Text>;
  }
  const head = {
    cells: [
      { key: 'key', content: 'Issue' },
      { key: 'summary', content: 'Summary' },
      { key: 'status', content: 'Status' },
      { key: 'assignee', content: 'Assignee' },
      { key: 'due', content: 'Due', isSortable: true },
      { key: 'why', content: 'Linked by' },
      { key: 'warn', content: '' },
    ],
  };
  const rows = linked.map((i) => ({
    key: `j-${i.key}`,
    cells: [
      { key: i.key, content: <Link href={`/browse/${i.key}`} openNewTab>{i.key}</Link> },
      { key: 'summary', content: i.summary },
      { key: 'status', content: i.status },
      { key: 'assignee', content: i.assignee || 'Unassigned' },
      { key: i.dueDate || 'zz', content: i.dueDate || '—' },
      { key: 'why', content: i.matchedLabels.join(', ') },
      { key: 'warn', content: WARNING[i.warning] ? <Lozenge appearance={WARNING[i.warning].appearance}>{WARNING[i.warning].label}</Lozenge> : '' },
    ],
  }));
  return <DynamicTable head={head} rows={rows} rowsPerPage={10} />;
}

function nextAction(analysis, view) {
  const s = analysis.summary;
  const openTasks = view.tasks.filter((t) => t.statusCategory !== 'done');
  if (s.ripple.open > 0) return `Review ${s.ripple.open} possible contradiction${s.ripple.open > 1 ? 's' : ''} (confirm or dismiss) so the cost is complete.`;
  if (view.planned.length && (!view.decision || view.decision.version !== analysis.version)) {
    return 'Decide: keep the edit (and assign the retakes) or revert it.';
  }
  if (openTasks.length) return `Record the ${openTasks.length} retake task${openTasks.length > 1 ? 's' : ''} in Jira, then mark them as recorded.`;
  const stale = s.assets.retake + s.assets.new;
  if (stale > 0) {
    return `${stale} asset${stale > 1 ? 's do' : ' does'} not match the script and ${stale > 1 ? 'have' : 'has'} no open retake task. Assign retakes, or mark ${stale > 1 ? 'them' : 'it'} as recorded if the existing recording is still right.`;
  }
  if (s.assets.review > 0) return 'Check the punctuation changes marked "Review" with the voice director.';
  return null;
}

export function DecisionPanel({ pageId, analysis, view, loading, error, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [confirmRevert, setConfirmRevert] = useState(false);

  if (loading && !view) return <Spinner label="Working out the decision" />;
  if (error && !view) {
    return <SectionMessage appearance="error" title="Could not load the decision"><Text>{error.message}</Text></SectionMessage>;
  }
  if (!view) return null;

  const { cost } = view;
  const currency = cost.currency;
  const langs = analysis.summary.languages;

  const act = async (name) => {
    setBusy(true);
    setActionError(null);
    setResult(null);
    try {
      const res = await call(name, { pageId });
      setResult({ name, ...res });
      onChanged(res.view);
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
      setConfirmRevert(false);
    }
  };

  const missing = [...new Set([...cost.keep.missingRates, ...cost.revert.missingRates])];
  const nothingToDecide = cost.keep.lines.length === 0 && cost.revert.lines.length === 0;
  const next = nextAction(analysis, view);
  const showTasks = view.tasks.length > 0 || view.planned.length > 0;

  return (
    <Stack space="space.200">
      {next && (
        <SectionMessage appearance="information" title="Next action">
          <Text>{next}</Text>
        </SectionMessage>
      )}

      {!nothingToDecide && (
        <Inline space="space.300" shouldWrap alignBlock="start">
          <Box padding="space.200" backgroundColor="color.background.neutral.subtle" xcss={style0}>
            <Stack space="space.100">
              <Heading size="small">Keep the edit</Heading>
              <Text size="large" weight="bold">{fmt(cost.keep.total, currency)}</Text>
              <Text size="small" color="color.text.subtlest">
                Redo {cost.keep.lines.length} line{cost.keep.lines.length === 1 ? '' : 's'}: stale assets plus confirmed contradictions.
              </Text>
              <CostTable side={cost.keep} currency={currency} languages={langs} />
              <Button appearance="primary" isDisabled={busy || !view.canEdit} onClick={() => act('keepEdit')}>
                {busy ? 'Working…' : 'Keep the edit and assign retakes'}
              </Button>
            </Stack>
          </Box>
          <Box padding="space.200" backgroundColor="color.background.neutral.subtle" xcss={style0}>
            <Stack space="space.100">
              <Heading size="small">Revert</Heading>
              <Text size="large" weight="bold">{fmt(cost.revert.total, currency)}</Text>
              <Text size="small" color="color.text.subtlest">
                Redo anything already made from the new text ({cost.revert.lines.length} line{cost.revert.lines.length === 1 ? '' : 's'}).
              </Text>
              <CostTable side={cost.revert} currency={currency} languages={langs} />
              <Button appearance="warning" isDisabled={busy || !view.canEdit} onClick={() => setConfirmRevert(true)}>Revert the edit…</Button>
            </Stack>
          </Box>
        </Inline>
      )}
      {!nothingToDecide && (
        <Text size="small" color="color.text.subtlest">
          Estimates use the rates in Settings: session fee per voice + rate per line × lines, per language.
          {cost.reviewLines ? ` ${cost.reviewLines} line(s) with punctuation changes are listed for review and not costed.` : ''}
        </Text>
      )}
      {!nothingToDecide && missing.length > 0 && (
        <SectionMessage appearance="warning" title="Rates missing">
          <Text>{`No rates set for ${missing.join(', ')}, so those languages count as 0. Add them in Settings.`}</Text>
        </SectionMessage>
      )}

      {actionError && <SectionMessage appearance="error" title="That didn't work"><Text>{actionError.message}</Text></SectionMessage>}
      {result && (
        <SectionMessage appearance="success" title={result.name === 'keepEdit' ? 'Retakes assigned' : 'Edit reverted'}>
          {result.name === 'revertEdit' && <Text>{`Restored ${result.reverted.length} line(s) in Confluence${result.missing.length ? `; could not find ${result.missing.join(', ')}` : ''}.`}</Text>}
          <Text>{[
            result.report.created.length ? `Created ${result.report.created.join(', ')}` : '',
            result.report.updated.length ? `Updated ${result.report.updated.join(', ')}` : '',
            result.report.closed.length ? `Closed ${result.report.closed.join(', ')} (no longer needed)` : '',
            result.report.unchanged.length ? `Unchanged ${result.report.unchanged.join(', ')}` : '',
          ].filter(Boolean).join('. ') || 'No Jira changes were needed.'}</Text>
          {result.jiraError && <Text>{result.jiraError}</Text>}
        </SectionMessage>
      )}

      {showTasks && (
        <Stack space="space.100">
          <Heading size="small">Retake tasks</Heading>
          {view.tasks.length ? (
            <Stack space="space.075">
              {view.tasks.map((t) => (
                <Inline key={t.issueKey} space="space.100" alignBlock="center">
                  <Lozenge appearance={t.statusCategory === 'done' ? 'success' : 'inprogress'}>{t.status}</Lozenge>
                  <Link href={`/browse/${t.issueKey}`} openNewTab>{t.issueKey}</Link>
                  <Text>{t.summary}</Text>
                </Inline>
              ))}
            </Stack>
          ) : (
            <Stack space="space.075">
              <Text color="color.text.subtlest">
                {`Keeping the edit creates ${view.planned.length} task${view.planned.length > 1 ? 's' : ''} in ${view.jiraProjectKey || 'Jira (choose a project in Settings)'}:`}
              </Text>
              <List type="unordered">
                {view.planned.map((p) => <ListItem key={p.summary}><Text>{p.summary}</Text></ListItem>)}
              </List>
            </Stack>
          )}
        </Stack>
      )}

      <Stack space="space.100">
        <Heading size="small">Linked Jira work</Heading>
        {view.jiraError
          ? <SectionMessage appearance="warning" title="Jira unavailable"><Text>{view.jiraError}</Text></SectionMessage>
          : <LinkedWork linked={view.linked} />}
      </Stack>

      <ModalTransition>
        {confirmRevert && (
          <Modal onClose={() => setConfirmRevert(false)}>
            <ModalHeader><ModalTitle>Revert the edit?</ModalTitle></ModalHeader>
            <ModalBody>
              <Text>
                {`RetakeRadar will edit the Confluence page as you and restore ${analysis.lines.filter((l) => ['retake', 'review'].includes(l.status) && l.text !== null).length} changed line(s) to the text they were recorded from. Open retake tasks that are no longer needed are closed. You can undo it from the page history.`}
              </Text>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirmRevert(false)}>Cancel</Button>
              <Button appearance="warning" isDisabled={busy} onClick={() => act('revertEdit')}>{busy ? 'Reverting…' : 'Revert lines'}</Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
}
