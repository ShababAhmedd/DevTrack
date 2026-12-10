// Demo feedback: asks the server whether the session is still valid.
// Called on every page change, because most pages do not call the API yet.
// If an admin deactivated the user or changed their role, the server answers 401,
// apiFetch's refresh is refused too, and the user is sent to /login
// (FR-AUTH-02, NFR-SEC-02).

import { apiFetch } from './client.ts';
import { getAccessToken } from './token.ts';

export async function checkSession(): Promise<void> {
  if (!getAccessToken()) {
    return; // not signed in: the page guards handle it
  }
  try {
    await apiFetch('/auth/me');
  } catch {
    // Network error: keep the user signed in; the next page change checks again.
  }
}
