import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkSession } from './session.ts';
import { getAccessToken, setAccessToken } from './token.ts';

const assign = vi.fn();
const fetchMock = vi.fn();

function reply(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  setAccessToken(null);
  assign.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('window', { location: { pathname: '/projects', assign } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('checkSession', () => {
  it('does nothing when no one is signed in', async () => {
    await checkSession();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('asks GET /auth/me with the access token and keeps a valid session', async () => {
    setAccessToken('token-1');
    fetchMock.mockResolvedValueOnce(reply(200));

    await checkSession();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/auth/me');
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get('Authorization')).toBe(
      'Bearer token-1',
    );
    expect(getAccessToken()).toBe('token-1');
    expect(assign).not.toHaveBeenCalled();
  });

  it('signs out a deactivated user and sends them to /login', async () => {
    setAccessToken('token-1');
    fetchMock
      .mockResolvedValueOnce(reply(401)) // GET /auth/me: user deactivated
      .mockResolvedValueOnce(reply(401)); // POST /auth/refresh: refused

    await checkSession();

    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/auth/refresh');
    expect(getAccessToken()).toBeNull();
    expect(assign).toHaveBeenCalledWith('/login');
  });

  it('keeps the user signed in on a network error', async () => {
    setAccessToken('token-1');
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(checkSession()).resolves.toBeUndefined();

    expect(getAccessToken()).toBe('token-1');
    expect(assign).not.toHaveBeenCalled();
  });
});
