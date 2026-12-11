import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addMembers,
  archiveProject,
  createProject,
  getProject,
  listCandidates,
  listMembers,
  listProjects,
  ProjectsError,
  updateProject,
  removeMember,
} from './projects.ts';
import { setAccessToken } from './token.ts';

const fetchMock = vi.fn();

function reply(status: number, body: unknown = {}): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), { status });
}

async function errorOf(p: Promise<unknown>): Promise<ProjectsError> {
  const error = await p.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ProjectsError);
  return error as ProjectsError;
}

beforeEach(() => {
  setAccessToken('token');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('listProjects', () => {
  it('asks for one page', async () => {
    fetchMock.mockResolvedValue(
      reply(200, { items: [], total: 0, page: 2, size: 25 }),
    );
    const page = await listProjects({ page: 2, size: 25 });
    expect(page.total).toBe(0);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/projects?page=2&size=25');
  });
});

describe('getProject', () => {
  it('encodes the key in the path', async () => {
    fetchMock.mockResolvedValue(reply(200, { key: 'ECOM' }));
    await getProject('a/b');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/projects/a%2Fb');
  });
  it('404 becomes not-found', async () => {
    fetchMock.mockResolvedValue(reply(404, { code: 'NOT_FOUND' }));
    expect((await errorOf(getProject('ECOM'))).kind).toBe('not-found');
  });
});

describe('listMembers', () => {
  it('returns the members', async () => {
    fetchMock.mockResolvedValue(reply(200, [{ id: '1', name: 'Karim' }]));
    expect(await listMembers('ECOM')).toEqual([{ id: '1', name: 'Karim' }]);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/projects/ECOM/members');
  });
  it('a network failure becomes server', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'));
    expect((await errorOf(listMembers('ECOM'))).kind).toBe('server');
  });
});

describe('listCandidates', () => {
  it('sends the search only when there is one', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(reply(200, [])));
    await listCandidates('ECOM', '  aye ');
    await listCandidates('ECOM', '   ');
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/v1/projects/ECOM/member-candidates?q=aye',
    );
    expect(fetchMock.mock.calls[1][0]).toBe(
      '/api/v1/projects/ECOM/member-candidates?',
    );
  });
  it('403 becomes forbidden', async () => {
    fetchMock.mockResolvedValue(reply(403, { code: 'FORBIDDEN_ROLE' }));
    expect((await errorOf(listCandidates('ECOM', ''))).kind).toBe('forbidden');
  });
});

describe('addMembers', () => {
  it('posts the user ids and returns the new list', async () => {
    fetchMock.mockResolvedValue(reply(200, [{ id: '4' }]));
    const members = await addMembers('ECOM', ['4', '5']);
    expect(members).toEqual([{ id: '4' }]);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ userIds: ['4', '5'] }));
  });
  it('maps archived, forbidden and invalid', async () => {
    fetchMock.mockResolvedValueOnce(reply(409, { code: 'PROJECT_ARCHIVED' }));
    expect((await errorOf(addMembers('ECOM', ['4']))).kind).toBe('archived');
    fetchMock.mockResolvedValueOnce(reply(403, { code: 'FORBIDDEN_ROLE' }));
    expect((await errorOf(addMembers('ECOM', ['4']))).kind).toBe('forbidden');
    fetchMock.mockResolvedValueOnce(reply(400, { code: 'VALIDATION_FAILED' }));
    expect((await errorOf(addMembers('ECOM', ['4']))).kind).toBe('invalid');
  });
});

describe('removeMember', () => {
  it('sends DELETE and accepts 204 without a body', async () => {
    fetchMock.mockResolvedValue(reply(204));
    await expect(removeMember('ECOM', '9')).resolves.toBeUndefined();
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('DELETE');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/projects/ECOM/members/9');
  });
  it('422 MANAGER_NOT_REMOVABLE becomes manager', async () => {
    fetchMock.mockResolvedValue(reply(422, { code: 'MANAGER_NOT_REMOVABLE' }));
    expect((await errorOf(removeMember('ECOM', '7'))).kind).toBe('manager');
  });
  it('any other failure becomes server', async () => {
    fetchMock.mockResolvedValue(reply(500));
    expect((await errorOf(removeMember('ECOM', '9'))).kind).toBe('server');
  });
});

describe('createProject', () => {
  const body = {
    name: 'Shop',
    key: 'ecom',
    startDate: '2026-11-02',
    endDate: '2027-01-22',
    description: '',
    objectives: '',
  };
  it('posts the project and returns the saved one', async () => {
    fetchMock.mockResolvedValue(reply(201, { key: 'ECOM' }));
    expect((await createProject(body)).key).toBe('ECOM');
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/projects');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify(body));
  });
  it('409 PROJECT_KEY_TAKEN becomes key-taken', async () => {
    fetchMock.mockResolvedValue(reply(409, { code: 'PROJECT_KEY_TAKEN' }));
    expect((await errorOf(createProject(body))).kind).toBe('key-taken');
  });
  it('422 VALIDATION_FAILED becomes invalid', async () => {
    fetchMock.mockResolvedValue(reply(422, { code: 'VALIDATION_FAILED' }));
    expect((await errorOf(createProject(body))).kind).toBe('invalid');
  });
});

describe('updateProject and archiveProject', () => {
  it('patches only the given fields', async () => {
    fetchMock.mockResolvedValue(reply(200, { key: 'ECOM' }));
    await updateProject('ECOM', { name: 'New' });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('PATCH');
    expect(init.body).toBe(JSON.stringify({ name: 'New' }));
  });
  it('archiving sends isArchived true', async () => {
    fetchMock.mockResolvedValue(reply(200, { key: 'ECOM', isArchived: true }));
    await archiveProject('ECOM');
    expect((fetchMock.mock.calls[0][1] as RequestInit).body).toBe(
      JSON.stringify({ isArchived: true }),
    );
  });
  it('403 becomes forbidden', async () => {
    fetchMock.mockResolvedValue(reply(403, { code: 'FORBIDDEN_ROLE' }));
    expect((await errorOf(archiveProject('ECOM'))).kind).toBe('forbidden');
  });
});
