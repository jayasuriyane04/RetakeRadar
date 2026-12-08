import api, { route } from '@forge/api';

export class RateLimitedError extends Error {
  constructor(retryAfter) {
    super('Confluence is rate limiting requests. Try again shortly.');
    this.name = 'RateLimitedError';
    this.retryAfter = retryAfter;
  }
}

export class PageAccessError extends Error {
  constructor(status) {
    super(status === 404
      ? 'Page not found, or you do not have permission to view it.'
      : `Confluence returned ${status} for this page.`);
    this.name = 'PageAccessError';
    this.status = status;
  }
}

/** Accept a page ID or any Confluence page URL containing /pages/<id>. */
export function parsePageRef(input) {
  const text = String(input || '').trim();
  if (/^\d+$/.test(text)) return text;
  const m = /\/pages\/(?:edit-v2\/|viewpage\.action\?pageId=)?(\d+)/.exec(text) || /pageId=(\d+)/.exec(text);
  return m ? m[1] : null;
}

function requester(asUser) {
  return asUser ? api.asUser() : api.asApp();
}

/**
 * Fetch a page. With asUser the user's own Confluence permissions apply.
 * @returns {Promise<{id,title,spaceId,version:number,storage:string|null,webui:string|null}>}
 */
export async function fetchPage(pageId, { asUser = true, body = true } = {}) {
  const path = body
    ? route`/wiki/api/v2/pages/${pageId}?body-format=storage`
    : route`/wiki/api/v2/pages/${pageId}`;
  const res = await requester(asUser).requestConfluence(path, { headers: { Accept: 'application/json' } });
  if (res.status === 429) {
    throw new RateLimitedError(Number(res.headers.get('retry-after')) || 30);
  }
  if (!res.ok) throw new PageAccessError(res.status);
  const page = await res.json();
  return {
    id: String(page.id),
    title: page.title,
    spaceId: page.spaceId,
    version: page.version?.number ?? 0,
    storage: page.body?.storage?.value ?? null,
    webui: page._links?.webui ?? null,
  };
}

/** True if the current user can view the page (cheap metadata call). */
export async function userCanView(pageId) {
  try {
    await fetchPage(pageId, { asUser: true, body: false });
    return true;
  } catch (e) {
    if (e instanceof PageAccessError) return false;
    throw e;
  }
}
