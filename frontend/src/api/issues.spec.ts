import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIssue, getIssue, IssuesError, updateIssue } from './issues.ts';
import { setAccessToken } from './token.ts';

const fetchMock = vi.fn();

function reply(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status });
}

async function errorOf(p: Promise<unknown>): Promise<IssuesError> {
  const error = await p.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(IssuesError);
  return error as IssuesError;
}

beforeEach(() => {
  setAccessToken('token');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const bug = {
  environment: 'Staging, Chrome 130',
  stepsToReproduce: '1. Register twice',
  expectedResult: 'Refused',
  actualResult: 'Accepted',
  severity: 'MAJOR' as const,
};

describe('createIssue', () => {
  it('posts the issue to its project and returns the saved one', async () => {
    fetchMock.mockResolvedValue(reply(201, { key: 'ECOM-125' }));
    const issue = await createIssue('ECOM', {
      type: 'BUG',
      title: 'Duplicate registration allowed',
      description: '',
      priority: 'HIGH',
      assigneeId: '14',
      bug,
    });
    expect(issue.key).toBe('ECOM-125');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/projects/ECOM/issues');
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    // the server reads the bug fields at the top level (AGL-14.1)
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({ type: 'BUG', assigneeId: '14', ...bug });
    expect(body).not.toHaveProperty('bug');
  });
  it('maps the assignee, points and archived refusals', async () => {
    const story = {
      type: 'STORY' as const,
      title: 'Customer registration',
      description: '',
      priority: 'MEDIUM' as const,
      storyPoints: 5,
      assigneeId: '99',
    };
    fetchMock.mockResolvedValueOnce(
      reply(422, { code: 'ASSIGNEE_NOT_MEMBER' }),
    );
    expect((await errorOf(createIssue('ECOM', story))).kind).toBe('assignee');
    fetchMock.mockResolvedValueOnce(reply(422, { code: 'INVALID_POINTS' }));
    expect((await errorOf(createIssue('ECOM', story))).kind).toBe('points');
    fetchMock.mockResolvedValueOnce(reply(409, { code: 'PROJECT_ARCHIVED' }));
    expect((await errorOf(createIssue('ECOM', story))).kind).toBe('archived');
    fetchMock.mockResolvedValueOnce(reply(422, { code: 'VALIDATION_FAILED' }));
    expect((await errorOf(createIssue('ECOM', story))).kind).toBe('invalid');
  });
});

describe('getIssue', () => {
  it('encodes the key in the path', async () => {
    fetchMock.mockResolvedValue(reply(200, { key: 'ECOM-101' }));
    await getIssue('a/b');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/issues/a%2Fb');
  });
  it('404 becomes not-found (missing or not a member: BR-03)', async () => {
    fetchMock.mockResolvedValue(reply(404, { code: 'NOT_FOUND' }));
    expect((await errorOf(getIssue('HRMS-5'))).kind).toBe('not-found');
  });
  it('a network failure becomes server', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'));
    expect((await errorOf(getIssue('ECOM-101'))).kind).toBe('server');
  });
});

describe('updateIssue', () => {
  it('sends PATCH with only the changes and If-Match', async () => {
    fetchMock.mockResolvedValue(reply(200, { key: 'ECOM-101', version: 8 }));
    const issue = await updateIssue('ECOM-101', 7, { priority: 'LOW' });
    expect(issue.version).toBe(8);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/issues/ECOM-101');
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('PATCH');
    expect(new Headers(init.headers).get('If-Match')).toBe('"7"');
    expect(init.body).toBe(JSON.stringify({ priority: 'LOW' }));
  });
  it('sends bug fields at the top level (AGL-14.3)', async () => {
    fetchMock.mockResolvedValue(reply(200, { key: 'ECOM-23', version: 3 }));
    await updateIssue('ECOM-23', 2, { bug: { severity: 'CRITICAL' } });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({ severity: 'CRITICAL' });
  });
  it('gives the saved issue with a conflict', async () => {
    const current = { key: 'ECOM-86', version: 7 };
    fetchMock.mockResolvedValueOnce(
      reply(409, { code: 'VERSION_CONFLICT', current }),
    );
    const conflict = await errorOf(updateIssue('ECOM-86', 5, { title: 'x' }));
    expect(conflict.kind).toBe('conflict');
    expect(conflict.current).toEqual(current);
  });

  it('maps forbidden, conflict, archived and server', async () => {
    fetchMock.mockResolvedValueOnce(reply(403, { code: 'FORBIDDEN_ROLE' }));
    expect(
      (await errorOf(updateIssue('ECOM-101', 1, { storyPoints: 5 }))).kind,
    ).toBe('forbidden');
    fetchMock.mockResolvedValueOnce(reply(409, { code: 'VERSION_CONFLICT' }));
    const conflict = await errorOf(updateIssue('ECOM-101', 1, { title: 'x' }));
    expect(conflict.kind).toBe('conflict');
    expect(conflict.message).toBe(
      'Someone else changed this issue; try again.',
    );
    fetchMock.mockResolvedValueOnce(reply(409, { code: 'PROJECT_ARCHIVED' }));
    expect(
      (await errorOf(updateIssue('ECOM-101', 1, { title: 'x' }))).kind,
    ).toBe('archived');
    fetchMock.mockResolvedValueOnce(reply(500));
    expect(
      (await errorOf(updateIssue('ECOM-101', 1, { title: 'x' }))).kind,
    ).toBe('server');
  });
});
