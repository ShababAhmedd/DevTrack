// Where the backend API lives (SRS §5.3: base path /api/v1). apiFetch and the
// auth calls build every URL with apiPath, so callers pass paths like '/me/password'.
export const API_BASE = '/api/v1';

export function apiPath(path: string): string {
  return `${API_BASE}${path}`;
}
