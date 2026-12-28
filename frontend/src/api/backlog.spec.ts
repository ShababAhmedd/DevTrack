import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BacklogError, listBacklog, rankIssue } from './backlog.ts';
import { setAccessToken } from './token.ts';

const fetchMock = vi.fn();

function reply(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status });
}

async function errorOf(p: Promise<unknown>): Promise<BacklogError> {
  const error = await p.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(BacklogError);
  return error as BacklogError;
}

beforeEach(() => {
  setAccessToken('token');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('listBacklog', () => {
  it('asks for one page of the project backlog', async () => {
    fetchMock.mockResolvedValue(
      reply(200, { items: [{ key: 'ECOM-120' }], total: 1, page: 2, size: 25 }),
    );
    const page = await listBacklog('ECOM', 2, 25);
    expect(page.items[0].key).toBe('ECOM-120');
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/v1/projects/ECOM/backlog?page=2&size=25',
    );
  });

  it('gives "not found" for a non-member or an unknown project (BR-03)', async () => {
    fetchMock.mockResolvedValue(reply(404, { code: 'NOT_FOUND' }));
    expect((await errorOf(listBacklog('HRMS', 1, 25))).kind).toBe('not-found');
  });

  it('gives "server" when the backend cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    expect((await errorOf(listBacklog('ECOM', 1, 25))).kind).toBe('server');
  });
});

describe('rankIssue', () => {
  it('posts the move with beforeKey (FR-ISS-03 scenario)', async () => {
    fetchMock.mockResolvedValue(reply(200, { key: 'ECOM-120' }));
    const moved = await rankIssue('ECOM', 'ECOM-120', {
      beforeKey: 'ECOM-101',
    });
    expect(moved.key).toBe('ECOM-120');
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/v1/projects/ECOM/backlog/rank',
    );
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      issueKey: 'ECOM-120',
      beforeKey: 'ECOM-101',
    });
  });

  it('posts afterKey when moving down', async () => {
    fetchMock.mockResolvedValue(reply(200, { key: 'ECOM-101' }));
    await rankIssue('ECOM', 'ECOM-101', { afterKey: 'ECOM-125' });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({
      issueKey: 'ECOM-101',
      afterKey: 'ECOM-125',
    });
  });

  it('maps the refusals', async () => {
    const move = () => rankIssue('ECOM', 'ECOM-120', { beforeKey: 'ECOM-101' });
    fetchMock.mockResolvedValueOnce(reply(403, { code: 'FORBIDDEN_ROLE' }));
    expect((await errorOf(move())).kind).toBe('forbidden');
    fetchMock.mockResolvedValueOnce(reply(409, { code: 'PROJECT_ARCHIVED' }));
    expect((await errorOf(move())).kind).toBe('archived');
    fetchMock.mockResolvedValueOnce(reply(422, { code: 'VALIDATION_FAILED' }));
    expect((await errorOf(move())).kind).toBe('invalid');
    fetchMock.mockResolvedValueOnce(reply(404, { code: 'NOT_FOUND' }));
    expect((await errorOf(move())).kind).toBe('not-found');
    fetchMock.mockResolvedValueOnce(reply(500));
    expect((await errorOf(move())).kind).toBe('server');
  });
});
