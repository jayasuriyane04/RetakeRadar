import { invoke } from '@forge/bridge';

/** Call a resolver; resolve with data or reject with a user-facing Error. */
export async function call(name, payload = {}) {
  const res = await invoke(name, payload);
  if (!res || res.ok !== true) {
    const err = new Error(res?.error || 'Something went wrong. Please try again.');
    err.issues = res?.issues;
    throw err;
  }
  return res.data;
}
