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
    base: page._links?.base ?? null,
  };
}

async function writeJson(res, what) {
  if (res.status === 429) throw new RateLimitedError(Number(res.headers.get('retry-after')) || 30);
  if (res.status === 409) {
    const e = new Error('The page changed while RetakeRadar was saving. Re-scan and try again.');
    e.userFacing = true;
    throw e;
  }
  if (res.status === 401 || res.status === 403) {
    const e = new Error(`You do not have permission to ${what}.`);
    e.userFacing = true;
    throw e;
  }
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.errors?.[0]?.title || ''; } catch { /* no body */ }
    const e = new Error(`Confluence could not ${what} (${res.status})${detail ? `: ${detail}` : ''}.`);
    e.userFacing = true;
    e.status = res.status;
    throw e;
  }
  return res.json();
}

/** Replace a page body as the current user (their edit permission applies). */
export async function updatePageBody(page, storage, message) {
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${page.id}`, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: page.id,
      status: 'current',
      title: page.title,
      body: { representation: 'storage', value: storage },
      version: { number: page.version + 1, message },
    }),
  });
  return writeJson(res, 'edit this page');
}

export async function createPage({ spaceId, title, storage }) {
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ spaceId, status: 'current', title, body: { representation: 'storage', value: storage } }),
  });
  const page = await writeJson(res, 'create a page in this space');
  return String(page.id);
}

export async function listSpaces() {
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?limit=100&status=current&sort=name`, {
    headers: { Accept: 'application/json' },
  });
  const data = await writeJson(res, 'list spaces');
  return (data.results || [])
    .filter((s) => s.type !== 'personal')
    .map((s) => ({ id: String(s.id), key: s.key, name: s.name }));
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

/**
 * True if the current user may edit the page. Uses Confluence's own permitted
 * operations for the user (read:page:confluence), so space and page restrictions apply.
 */
export async function userCanEdit(pageId) {
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}/operations`, {
    headers: { Accept: 'application/json' },
  });
  if (res.status === 429) throw new RateLimitedError(Number(res.headers.get('retry-after')) || 30);
  if (!res.ok) return false;
  const data = await res.json();
  return (data.operations || []).some((o) => o.operation === 'update' && o.targetType === 'page');
}
