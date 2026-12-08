import React, { useEffect, useState } from 'react';
import {
  Box, Button, Heading, Inline, Label, SectionMessage, Select, Spinner, Stack, Text, Textfield,
 xcss,
} from '@forge/react';
import { call } from './api';

const style0 = xcss({ minWidth: '260px' });
const style1 = xcss({ maxWidth: '420px' });
const style2 = xcss({ minWidth: '320px' });
const style3 = xcss({ maxWidth: '160px' });
const style4 = xcss({ minWidth: '60px' });

function useOptions(name) {
  const [state, setState] = useState({ loading: true, options: [], error: null });
  useEffect(() => {
    let alive = true;
    call(name)
      .then((items) => alive && setState({ loading: false, options: items, error: null }))
      .catch((error) => alive && setState({ loading: false, options: [], error }));
    return () => { alive = false; };
  }, [name]);
  return state;
}

const projectOptions = (projects) => projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));

export function SampleLoader({ defaultProjectKey, onLoaded }) {
  const spaces = useOptions('listSpaces');
  const projects = useOptions('listProjects');
  const [spaceId, setSpaceId] = useState(null);
  const [projectKey, setProjectKey] = useState(defaultProjectKey || null);
  const [state, setState] = useState({ busy: false, error: null, done: null });

  const load = async () => {
    setState({ busy: true, error: null, done: null });
    try {
      const done = await call('loadSample', { spaceId, projectKey });
      setState({ busy: false, error: null, done });
      onLoaded(done.pageId);
    } catch (error) {
      setState({ busy: false, error, done: null });
    }
  };

  const spaceOpts = spaces.options.map((s) => ({ label: `${s.name} (${s.key})`, value: s.id }));
  const projOpts = projectOptions(projects.options);

  return (
    <Stack space="space.150">
      <Heading size="small">Load sample game</Heading>
      <Text>Creates a fictional script page (Emberfall) with a glossary, marks it as recorded, sets demo rates, and creates linked Jira issues, so you can try RetakeRadar in two minutes.</Text>
      <Inline space="space.200" shouldWrap>
        <Box xcss={style0}>
          <Label labelFor="sample-space">Confluence space</Label>
          {spaces.loading ? <Spinner size="small" /> : (
            <Select inputId="sample-space" options={spaceOpts} placeholder="Choose a space" onChange={(o) => setSpaceId(o?.value || null)} />
          )}
        </Box>
        <Box xcss={style0}>
          <Label labelFor="sample-project">Jira project for linked issues</Label>
          {projects.loading ? <Spinner size="small" /> : (
            <Select
              inputId="sample-project"
              options={projOpts}
              placeholder={projects.error ? 'Jira not available' : 'Choose a project'}
              isDisabled={Boolean(projects.error)}
              defaultValue={projOpts.find((o) => o.value === defaultProjectKey)}
              onChange={(o) => setProjectKey(o?.value || null)}
            />
          )}
        </Box>
      </Inline>
      {projects.error && <Text size="small" color="color.text.subtlest">{`${projects.error.message} The sample still works without Jira issues.`}</Text>}
      <Button appearance="discovery" isDisabled={!spaceId || state.busy} onClick={load}>
        {state.busy ? 'Creating sample…' : 'Load sample game'}
      </Button>
      {state.error && <SectionMessage appearance="error" title="Could not load the sample"><Text>{state.error.message}</Text></SectionMessage>}
      {state.done && !state.done.jiraError && <SectionMessage appearance="success" title="Sample loaded"><Text>{`Created ${state.done.title || 'the Emberfall page'}${state.done.issues ? ` and ${state.done.issues.length} linked Jira issues` : ''}. Open Script pages to try it.`}</Text></SectionMessage>}
      {state.done?.jiraError && <SectionMessage appearance="warning" title="Sample page created, Jira issues skipped"><Text>{state.done.jiraError}</Text></SectionMessage>}
    </Stack>
  );
}

export function SettingsPanel({ settings, onSaved }) {
  const projects = useOptions('listProjects');
  const [languages, setLanguages] = useState(settings.languages.join(', '));
  const [primary, setPrimary] = useState(settings.primary);
  const [currency, setCurrency] = useState(settings.currency || 'USD');
  const [projectKey, setProjectKey] = useState(settings.jiraProjectKey || '');
  const [rates, setRates] = useState(settings.rates || {});
  const [state, setState] = useState({ busy: false, error: null, saved: false });

  const langList = [...new Set([primary, ...languages.split(/[,\s]+/)].map((l) => l.trim()).filter(Boolean))];
  const setRate = (lang, field, value) => setRates({ ...rates, [lang]: { ...(rates[lang] || {}), [field]: value } });

  const save = async () => {
    setState({ busy: true, error: null, saved: false });
    try {
      const next = await call('saveSettings', {
        settings: { primary: primary.trim(), languages: langList, currency, jiraProjectKey: projectKey, rates },
      });
      setLanguages(next.languages.join(', '));
      setRates(next.rates);
      setState({ busy: false, error: null, saved: true });
      onSaved(next);
    } catch (error) {
      setState({ busy: false, error, saved: false });
    }
  };

  const projOpts = projectOptions(projects.options);

  return (
    <Stack space="space.300">
      <Stack space="space.150">
        <Heading size="small">Project</Heading>
        <Box xcss={style1}>
          <Label labelFor="s-project">Jira project for retake tasks</Label>
          {projects.loading ? <Spinner size="small" /> : (
            <Select
              inputId="s-project"
              options={projOpts}
              isDisabled={Boolean(projects.error)}
              placeholder={projects.error ? 'Jira not available' : 'Choose a project'}
              defaultValue={projOpts.find((o) => o.value === projectKey)}
              onChange={(o) => setProjectKey(o?.value || '')}
            />
          )}
          {projects.error && <Text size="small" color="color.text.subtlest">{projects.error.message}</Text>}
        </Box>
      </Stack>

      <Stack space="space.150">
        <Heading size="small">Languages</Heading>
        <Inline space="space.200" shouldWrap>
          <Box>
            <Label labelFor="s-primary">Source language (original audio)</Label>
            <Textfield id="s-primary" value={primary} onChange={(e) => setPrimary(e.target.value)} />
          </Box>
          <Box xcss={style2}>
            <Label labelFor="s-langs">Languages with dubs and subtitles</Label>
            <Textfield id="s-langs" value={languages} onChange={(e) => setLanguages(e.target.value)} />
          </Box>
        </Inline>
        <Text size="small" color="color.text.subtlest">Language codes separated by commas, for example: en, fr, de, ja. A new language shows as not recorded until you mark it.</Text>
      </Stack>

      <Stack space="space.150">
        <Heading size="small">Rates (for cost estimates)</Heading>
        <Box xcss={style3}>
          <Label labelFor="s-currency">Currency</Label>
          <Textfield id="s-currency" value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
        </Box>
        {langList.map((lang) => (
          <Inline key={lang} space="space.150" alignBlock="end" shouldWrap>
            <Box xcss={style4}><Text weight="bold">{lang}</Text></Box>
            <Box>
              <Label labelFor={`r-${lang}-s`}>Session fee per voice</Label>
              <Textfield id={`r-${lang}-s`} type="number" min={0} value={rates[lang]?.sessionFee ?? ''} onChange={(e) => setRate(lang, 'sessionFee', e.target.value)} />
            </Box>
            <Box>
              <Label labelFor={`r-${lang}-l`}>Rate per voice line</Label>
              <Textfield id={`r-${lang}-l`} type="number" min={0} value={rates[lang]?.perLine ?? ''} onChange={(e) => setRate(lang, 'perLine', e.target.value)} />
            </Box>
            <Box>
              <Label labelFor={`r-${lang}-t`}>Rate per subtitle/text line</Label>
              <Textfield id={`r-${lang}-t`} type="number" min={0} value={rates[lang]?.subtitlePerLine ?? ''} onChange={(e) => setRate(lang, 'subtitlePerLine', e.target.value)} />
            </Box>
          </Inline>
        ))}
      </Stack>

      <Inline space="space.100" alignBlock="center">
        <Button appearance="primary" isDisabled={state.busy} onClick={save}>{state.busy ? 'Saving…' : 'Save settings'}</Button>
        {state.saved && <Text color="color.text.success">Saved. Re-scan a page to apply language changes.</Text>}
      </Inline>
      {state.error && <SectionMessage appearance="error" title="Could not save"><Text>{state.error.message}</Text></SectionMessage>}
    </Stack>
  );
}
