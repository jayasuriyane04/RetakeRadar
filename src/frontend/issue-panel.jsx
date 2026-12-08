import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Heading, Inline, Link, SectionMessage, Spinner, Stack, Text,
} from '@forge/react';
import { call } from './api';
import { DiffText, ASSET_LABEL } from './components';

const assetText = (keys) => keys.map((k) => {
  const [type, lang] = k.split(':');
  return `${ASSET_LABEL[type] || type} ${lang}`;
}).join(', ');

const Panel = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await call('getIssuePanel'));
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const mark = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await call('markTaskRecorded');
      setData(next);
      setMessage(next.closed ? 'All lines recorded. This task was closed.' : 'Marked as recorded.');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  if (error && !data) {
    return (
      <SectionMessage appearance="error" title="RetakeRadar could not load">
        <Text>{error.message}</Text>
        <Button onClick={load}>Try again</Button>
      </SectionMessage>
    );
  }
  if (!data) return <Spinner label="Loading retake details" />;
  if (!data.linked) {
    return <Text color="color.text.subtlest">This issue is not a RetakeRadar retake task. Retake tasks are created from the RetakeRadar page in Confluence when someone keeps a script edit.</Text>;
  }
  if (data.noAccess) {
    return <Text color="color.text.subtlest">You do not have access to the script page behind this task.</Text>;
  }

  const recordable = (data.items || []).filter((it) => it.reason !== 'contradiction');

  return (
    <Stack space="space.200">
      {data.pageTitle && (
        <Inline space="space.100" alignBlock="center">
          <Text>Script:</Text>
          {data.webui ? <Link href={`/wiki${data.webui}`} openNewTab>{data.pageTitle}</Link> : <Text>{data.pageTitle}</Text>}
        </Inline>
      )}
      {message && <SectionMessage appearance="success"><Text>{message}</Text></SectionMessage>}
      {error && <SectionMessage appearance="error"><Text>{error.message}</Text></SectionMessage>}
      {data.items?.length ? (
        <Stack space="space.200">
          {data.items.map((it) => (
            <Stack key={it.lineId} space="space.050">
              <Heading size="xsmall">{`${it.lineId} · ${it.character}`}</Heading>
              <Text size="small" color="color.text.subtlest">{assetText(it.assetKeys)}</Text>
              {it.reason === 'contradiction' ? (
                <Stack space="space.050">
                  <Text>{it.oldText}</Text>
                  <Text size="small" color="color.text.warning">{it.note}</Text>
                </Stack>
              ) : (
                <DiffText diff={it.diff} fallback={it.newText} />
              )}
            </Stack>
          ))}
          <Button appearance="primary" isDisabled={busy || recordable.length === 0} onClick={mark}>
            {busy ? 'Saving…' : `Mark ${recordable.length} line${recordable.length === 1 ? '' : 's'} as recorded`}
          </Button>
        </Stack>
      ) : (
        <Text>Nothing left to record for this task.</Text>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <Panel />
  </React.StrictMode>
);
