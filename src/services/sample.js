import { SAMPLE_ISSUES, SAMPLE_SETTINGS, SAMPLE_TITLE, isoDateIn, sampleStorage } from '../core/sample.js';
import { createPage } from './confluence.js';
import { trackPage } from './analysis.js';
import * as store from './store.js';
import * as jira from './jira.js';

export async function loadSample({ spaceId, projectKey, accountId }) {
  if (!spaceId) {
    const e = new Error('Choose a Confluence space for the sample page.');
    e.userFacing = true;
    throw e;
  }
  // 1. Settings: languages and demo rates (kept if the user already set rates).
  const current = await store.getSettings();
  await store.saveSettings({
    ...current,
    primary: SAMPLE_SETTINGS.primary,
    languages: SAMPLE_SETTINGS.languages,
    currency: current.currency || SAMPLE_SETTINGS.currency,
    rates: { ...SAMPLE_SETTINGS.rates, ...current.rates },
    jiraProjectKey: projectKey || current.jiraProjectKey,
  });

  // 2. Script page (unique title so the sample can be loaded more than once).
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const pageId = await createPage({ spaceId, title: `${SAMPLE_TITLE} ${stamp}`, storage: sampleStorage() });

  // 3. Track it: current text becomes the recorded baseline for every asset.
  const analysis = await trackPage(pageId, accountId);

  // 4. Linked Jira work (optional: skipped with a message if Jira isn't available).
  const issues = [];
  let jiraError = null;
  if (projectKey) {
    try {
      // Reuse sample issues from an earlier load so the linked work isn't duplicated.
      const existing = await jira.searchIssues(
        `project = "${projectKey}" AND labels = rr-sample ORDER BY created DESC`, ['summary'], 100,
      );
      const bySummary = new Map();
      for (const i of existing) if (!bySummary.has(i.fields.summary)) bySummary.set(i.fields.summary, i.key);
      for (const spec of SAMPLE_ISSUES) {
        const dueDate = spec.dueInDays === undefined ? undefined : isoDateIn(spec.dueInDays);
        const found = bySummary.get(spec.summary);
        if (found) {
          if (dueDate) await jira.updateIssue(found, { dueDate });
          issues.push(found);
          continue;
        }
        const key = await jira.createIssue({
          projectKey,
          summary: spec.summary,
          labels: [...spec.labels, 'rr-sample'],
          dueDate,
          description: {
            type: 'doc', version: 1,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Sample issue created by RetakeRadar for the Emberfall demo.' }] }],
          },
        });
        if (spec.done) await jira.closeIssue(key);
        issues.push(key);
      }
    } catch (e) {
      jiraError = e.userFacing ? e.message : 'Could not create the sample Jira issues.';
      if (!e.userFacing) console.error('RetakeRadar sample issues failed', e);
    }
  }

  return { pageId, title: analysis.title, issues, jiraError };
}
