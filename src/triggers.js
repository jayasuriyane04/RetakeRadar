// Page-update trigger → async queue → analysis.
// The trigger only filters and enqueues; the consumer (up to 900 s) does the work.
import { Queue, InvocationError, InvocationErrorCode } from '@forge/events';
import * as store from './services/store.js';
import { analyzePage } from './services/analysis.js';
import { RateLimitedError, PageAccessError } from './services/confluence.js';

const queue = new Queue({ key: 'page-analysis' });

export async function onPageEvent(event) {
  const content = event?.content;
  if (!content || content.type !== 'page' || content.subType === 'live') return;
  const pageId = String(content.id);
  if (!(await store.isTracked(pageId))) return;
  await queue.push({ body: { pageId, version: content.version?.number ?? null } });
}

export async function analysisConsumer(event) {
  const { pageId, version } = event?.body || {};
  if (!pageId) return undefined;
  try {
    // Repeated or out-of-order events: skip if a newer (or same) version is already analysed.
    const meta = await store.loadAnalysisMeta(pageId);
    if (meta && version && meta.version >= version) return undefined;
    if (!(await store.isTracked(pageId))) return undefined;
    await analyzePage(pageId, { asUser: false, trigger: 'page-updated' });
    return undefined;
  } catch (e) {
    if (e instanceof RateLimitedError) {
      return new InvocationError({
        retryAfter: Math.min(e.retryAfter, 900),
        retryReason: InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED,
      });
    }
    if (e instanceof PageAccessError) {
      console.warn(`RetakeRadar: page ${pageId} not readable by the app (${e.status}); skipped.`);
      return undefined;
    }
    throw e;
  }
}
