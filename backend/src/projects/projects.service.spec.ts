import type { ExecutionContext } from '@nestjs/common';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import type { DatabaseService } from '../database/database.service.js';
import { CreateProjectDto } from './dto/create-project.dto.js';
import {
  assertAssignableMember,
  ProjectMemberGuard,
} from './project-access.js';
import { UpdateProjectDto } from './dto/update-project.dto.js';
import { ProjectsService } from './projects.service.js';

const projectRow = {
  id: '1',
  key: 'ECOM',
  name: 'E-Commerce Platform',
  description: '',
  objectives: '',
  start_date: '2026-11-02',
  end_date: '2027-01-22',
  manager_id: '7',
  is_archived: false,
  created_at: new Date('2026-11-25T00:00:00Z'),
};
const pm = { id: '7', role: 'PROJECT_MANAGER' };
const member = { id: '9', role: 'TEAM_MEMBER' };
const dto = (over: object = {}) =>
  ({
    name: ' E-Commerce Platform ',
    key: 'ecom',
    startDate: '2026-11-02',
    endDate: '2027-01-22',
    ...over,
  }) as unknown as CreateProjectDto;

function make(opts: { taken?: boolean; insertError?: unknown } = {}) {
  const txCalls: { sql: string; params: unknown[] }[] = [];
  const query = vi.fn((sql: string, _p?: unknown[]) =>
    Promise.resolve(sql.includes('upper(key)') && opts.taken ? [{}] : []),
  );
  const transaction = vi.fn(
    async (
      fn: (q: (s: string, p?: unknown[]) => Promise<unknown[]>) => unknown,
    ) =>
      fn((sql, params = []) => {
        txCalls.push({ sql, params });
        if (opts.insertError && sql.startsWith('INSERT INTO projects')) {
          return Promise.reject(opts.insertError as Error);
        }
        return Promise.resolve(
          sql.includes('RETURNING') ? [{ id: '1' }] : [projectRow],
        );
      }),
  );
  const service = new ProjectsService({
    query,
    transaction,
  } as unknown as DatabaseService);
  return { service, query, txCalls };
}

describe('ProjectsService.create', () => {
  it('saves the key in uppercase, with the caller as manager and first member', async () => {
    const { service, txCalls } = make();
    const created = await service.create(dto(), pm);
    expect(txCalls[0].params[0]).toBe('ECOM');
    expect(txCalls[0].params[1]).toBe('E-Commerce Platform');
    expect(txCalls[0].params[6]).toBe('7');
    expect(txCalls[1].sql).toContain('project_members');
    expect(txCalls[1].params).toEqual(['1', '7']);
    expect(created.key).toBe('ECOM');
  });

  it.each([
    'E',
    'ECOM-1',
    'ECOMMERCE123',
    '',
    undefined,
    5,
    'straße',
    'ſſ',
    'ıı',
  ])('refuses key %j with 422 naming key', async (key) => {
    const { service } = make();
    await expect(service.create(dto({ key }), pm)).rejects.toMatchObject({
      status: 422,
      response: { field: 'key' },
    });
  });

  it('returns 409 PROJECT_KEY_TAKEN for a duplicate key in any case', async () => {
    const { service } = make({ taken: true });
    await expect(
      service.create(dto({ key: 'ecom' }), pm),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'PROJECT_KEY_TAKEN' },
    });
  });

  it('turns the unique-index violation of a simultaneous request into 409', async () => {
    const { service } = make({ insertError: { code: '23505' } });
    await expect(service.create(dto(), pm)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('does not hide other database errors', async () => {
    const { service } = make({ insertError: new Error('boom') });
    await expect(service.create(dto(), pm)).rejects.toThrow('boom');
  });
});

describe('ProjectsService BR-03 (membership)', () => {
  it('detail: non-member gets 404 and the query is limited to membership', async () => {
    const query = vi.fn().mockResolvedValue([]);
    const service = new ProjectsService({
      query,
    } as unknown as DatabaseService);
    await expect(service.detail('HRMS', member)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(query.mock.calls[0][0]).toContain('project_members');
    expect(query.mock.calls[0][1]).toEqual(['9', false, 'HRMS']);
  });

  it('list: admin is not limited, others are', async () => {
    const query = vi.fn((sql: string, _p?: unknown[]) =>
      Promise.resolve(sql.includes('count(*)') ? [{ total: 0 }] : []),
    );
    const service = new ProjectsService({
      query,
    } as unknown as DatabaseService);
    await service.list({ page: 2, size: 10 }, { id: '1', role: 'ADMIN' });
    await service.list({ page: 1, size: 25 }, member);
    expect(query.mock.calls[0][1]).toEqual(['1', true, 10, 10]);
    expect(query.mock.calls[2][1]).toEqual(['9', false, 25, 0]);
  });
});

describe('CreateProjectDto', () => {
  const errorsOf = async (over: object) =>
    (
      await validate(
        plainToInstance(
          CreateProjectDto,
          JSON.parse(JSON.stringify(dto(over))),
        ),
      )
    ).map((e) => e.property);

  it('accepts a valid body', async () => {
    expect(await errorsOf({})).toEqual([]);
  });
  it('refuses a name over 120 characters or empty', async () => {
    expect(await errorsOf({ name: 'x'.repeat(121) })).toContain('name');
    expect(await errorsOf({ name: '   ' })).toContain('name');
  });
  it('refuses an end date before the start date', async () => {
    expect(await errorsOf({ endDate: '2026-11-01' })).toContain('endDate');
    expect(await errorsOf({ endDate: '2026-11-02' })).toEqual([]);
  });
  it('refuses dates that do not exist', async () => {
    expect(await errorsOf({ startDate: '2026-02-31' })).toContain('startDate');
  });
});

describe('ProjectsService members (FR-PRJ-03, BR-06)', () => {
  const project = { id: '1', key: 'ECOM', managerId: '7', isArchived: false };
  const admin = { id: '1', role: 'ADMIN' };

  function makeTx(
    opts: {
      activeIds?: string[];
      deleted?: boolean;
      archivedNow?: boolean;
      unassigned?: string[];
    } = {},
  ) {
    const calls: { sql: string; params: unknown[] }[] = [];
    const transaction = vi.fn(
      async (
        fn: (q: (s: string, p?: unknown[]) => Promise<unknown[]>) => unknown,
      ) =>
        fn((sql, params = []) => {
          calls.push({ sql, params });
          if (sql.includes('FOR SHARE')) {
            return Promise.resolve([
              { is_archived: opts.archivedNow === true },
            ]);
          }
          if (sql.includes('u.id = ANY')) {
            return Promise.resolve(
              (opts.activeIds ?? []).map((id) => ({ id })),
            );
          }
          if (sql.includes('DELETE FROM project_members')) {
            return Promise.resolve(
              opts.deleted === false ? [] : [{ full_name: 'Karim' }],
            );
          }
          if (sql.startsWith('UPDATE issues')) {
            return Promise.resolve(
              (opts.unassigned ?? []).map((id) => ({ id })),
            );
          }
          return Promise.resolve([]);
        }),
    );
    const query = vi.fn().mockResolvedValue([]);
    const service = new ProjectsService({
      query,
      transaction,
    } as unknown as DatabaseService);
    return { service, calls };
  }

  it('add: only the manager or an admin; another member gets 403', async () => {
    const { service } = makeTx({ activeIds: ['5'] });
    await expect(
      service.addMembers(project, { userIds: ['5'] }, member),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.addMembers(project, { userIds: ['5'] }, pm),
    ).resolves.toEqual([]);
    await expect(
      service.addMembers(project, { userIds: ['5'] }, admin),
    ).resolves.toEqual([]);
  });

  it('add: is idempotent (ON CONFLICT DO NOTHING) and drops repeated ids', async () => {
    const { service, calls } = makeTx({ activeIds: ['5'] });
    await service.addMembers(project, { userIds: ['5', '5'] }, pm);
    const insert = calls.find((c) => c.sql.includes('INSERT INTO'));
    expect(insert?.sql).toContain(
      'ON CONFLICT (project_id, user_id) DO NOTHING',
    );
    expect(insert?.params).toEqual(['1', ['5'], '7']);
    expect(insert?.sql).toContain('MEMBER_ADDED');
  });

  it('add: unknown or inactive user gives 400 VALIDATION_FAILED and adds nobody', async () => {
    const { service, calls } = makeTx({ activeIds: ['5'] });
    await expect(
      service.addMembers(project, { userIds: ['5', '99'] }, pm),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'VALIDATION_FAILED', field: 'userIds' },
    });
    expect(calls.some((c) => c.sql.includes('INSERT INTO'))).toBe(false);
  });

  it('add and remove on an archived project give 409 PROJECT_ARCHIVED', async () => {
    const { service } = makeTx({ activeIds: ['5'] });
    const archived = { ...project, isArchived: true };
    await expect(
      service.addMembers(archived, { userIds: ['5'] }, pm),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'PROJECT_ARCHIVED' },
    });
    await expect(service.removeMember(archived, '5', pm)).rejects.toMatchObject(
      { status: 409, response: { code: 'PROJECT_ARCHIVED' } },
    );
  });

  it('archived after the guard read: re-checked under lock, 409 and nothing changes', async () => {
    const { service, calls } = makeTx({ activeIds: ['5'], archivedNow: true });
    await expect(
      service.addMembers(project, { userIds: ['5'] }, pm),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'PROJECT_ARCHIVED' },
    });
    await expect(service.removeMember(project, '5', pm)).rejects.toMatchObject({
      status: 409,
      response: { code: 'PROJECT_ARCHIVED' },
    });
    expect(calls.every((c) => c.sql.includes('FOR SHARE'))).toBe(true);
  });

  it('remove: the manager cannot be removed', async () => {
    const { service, calls } = makeTx();
    await expect(
      service.removeMember(project, '7', admin),
    ).rejects.toMatchObject({ status: 422 });
    expect(calls).toEqual([]);
  });

  it('remove: another member gets 403', async () => {
    const { service } = makeTx();
    await expect(
      service.removeMember(project, '5', member),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('remove: deletes the row, unassigns issues and logs the name in one transaction', async () => {
    const { service, calls } = makeTx();
    await service.removeMember(project, '5', pm);
    expect(calls.map((c) => c.sql.trim().split(/\s/)[0])).toEqual([
      'SELECT',
      'WITH',
      'UPDATE',
      'INSERT',
    ]);
    expect(calls[0].sql).toContain('FOR SHARE');
    expect(calls[2].sql).toContain('SET assignee_id = NULL');
    expect(calls[2].params).toEqual(['1', '5']);
    expect(calls[3].params).toEqual(['1', 'Karim', '7']);
  });

  it('remove: unassigned issues get a new version and one assignee history row each', async () => {
    const { service, calls } = makeTx({ unassigned: ['11', '12'] });
    await service.removeMember(project, '5', pm);
    const update = calls.find((c) => c.sql.startsWith('UPDATE issues'));
    expect(update?.sql).toContain('version = version + 1');
    const history = calls.find(
      (c) => c.sql.includes('INSERT INTO') && c.sql.includes("'assignee'"),
    );
    expect(history?.params).toEqual(['1', ['11', '12'], '7', 'Karim']);
  });

  it('remove: no issue history rows when nothing was assigned', async () => {
    const { service, calls } = makeTx();
    await service.removeMember(project, '5', pm);
    expect(calls.some((c) => c.sql.includes("'assignee'"))).toBe(false);
  });

  it('remove: a user who is not a member gives 404 and unassigns nothing', async () => {
    const { service, calls } = makeTx({ deleted: false });
    await expect(service.removeMember(project, '5', pm)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(calls.some((c) => c.sql.includes('UPDATE issues'))).toBe(false);
  });
});

describe('assertAssignableMember (BR-06)', () => {
  it('locks the membership row and refuses a non-member with ASSIGNEE_NOT_MEMBER', async () => {
    const q = vi.fn().mockResolvedValueOnce([{}]).mockResolvedValueOnce([]);
    await expect(assertAssignableMember(q, '1', '5')).resolves.toBeUndefined();
    expect(q.mock.calls[0][0]).toContain('FOR SHARE');
    await expect(assertAssignableMember(q, '1', '6')).rejects.toMatchObject({
      status: 422,
      response: { code: 'ASSIGNEE_NOT_MEMBER' },
    });
  });
});

describe('ProjectMemberGuard (BR-03)', () => {
  const ctx = (user: object) => {
    const req = { user, params: { key: 'hrms' } } as Record<string, unknown>;
    return {
      req,
      context: {
        switchToHttp: () => ({ getRequest: () => req }),
      } as unknown as ExecutionContext,
    };
  };

  it('non-member (and a missing project) get the same 404', async () => {
    const query = vi.fn().mockResolvedValue([]);
    const guard = new ProjectMemberGuard({
      query,
    } as unknown as DatabaseService);
    await expect(guard.canActivate(ctx(member).context)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(query.mock.calls[0][0]).toContain('project_members');
    expect(query.mock.calls[0][1]).toEqual(['9', false, 'hrms']);
  });

  it('a member passes and the project is put on the request', async () => {
    const query = vi
      .fn()
      .mockResolvedValue([
        { id: '3', key: 'HRMS', manager_id: '7', is_archived: false },
      ]);
    const guard = new ProjectMemberGuard({
      query,
    } as unknown as DatabaseService);
    const { req, context } = ctx(member);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.project).toEqual({
      id: '3',
      key: 'HRMS',
      managerId: '7',
      isArchived: false,
    });
  });
});

describe('ProjectsService.update (FR-PRJ-02, BR-14, BR-15)', () => {
  const admin = { id: '1', role: 'ADMIN' };
  const stranger = { id: '5', role: 'TEAM_MEMBER' };

  // lookup: rows returned by the SELECT ... FOR UPDATE. The UPDATE returns the row.
  function makeUpdate(lookup: object[]) {
    const calls: { sql: string; params: unknown[] }[] = [];
    const transaction = vi.fn(
      async (
        fn: (q: (s: string, p?: unknown[]) => Promise<unknown[]>) => unknown,
      ) =>
        fn((sql, params = []) => {
          calls.push({ sql, params });
          return Promise.resolve(
            sql.startsWith('UPDATE') ? [projectRow] : lookup,
          );
        }),
    );
    const service = new ProjectsService({
      transaction,
    } as unknown as DatabaseService);
    return { service, calls };
  }
  const saved = (over: object = {}) => [{ ...projectRow, ...over }];
  const code = (e: unknown) =>
    (e as { getResponse(): { code: string } }).getResponse().code;

  it('manager edits only the fields sent; the others keep the saved value', async () => {
    const { service, calls } = makeUpdate(saved());
    await service.update('ecom', { name: ' New ' }, pm);
    expect(calls[0].sql).toContain('FOR UPDATE');
    expect(calls[1].params).toEqual([
      '1',
      'New',
      '',
      '',
      '2026-11-02',
      '2027-01-22',
      false,
    ]);
  });

  it('admin who is not the manager can edit', async () => {
    const { service } = makeUpdate(saved());
    await expect(
      service.update('ECOM', { name: 'x' }, admin),
    ).resolves.toBeDefined();
  });

  it('another member gets 403 FORBIDDEN_ROLE', async () => {
    const { service, calls } = makeUpdate(saved());
    const err = await service
      .update('ECOM', { name: 'x' }, member)
      .catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(code(err)).toBe('FORBIDDEN_ROLE');
    expect(calls).toHaveLength(1);
  });

  it('non-member or missing project gets the same 404', async () => {
    const { service } = makeUpdate([]);
    await expect(service.update('ECOM', {}, stranger)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it.each(['NEWKEY', 'ECOM', 'ecom', 5, null])(
    'key %j in the body gives 422 FIELD_IMMUTABLE and saves nothing',
    async (key) => {
      const { service, calls } = makeUpdate(saved());
      const err = await service
        .update('ECOM', { key } as never, pm)
        .catch((e) => e);
      expect(err).toBeInstanceOf(UnprocessableEntityException);
      expect(code(err)).toBe('FIELD_IMMUTABLE');
      expect(err.getResponse().field).toBe('key');
      expect(calls.some((c) => c.sql.startsWith('UPDATE'))).toBe(false);
    },
  );

  it('checks endDate against the saved startDate when only endDate is sent', async () => {
    const { service } = makeUpdate(saved());
    const err = await service
      .update('ECOM', { endDate: '2026-11-01' }, pm)
      .catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse().field).toBe('endDate');
  });

  it('checks startDate against the saved endDate when only startDate is sent', async () => {
    const { service } = makeUpdate(saved());
    await expect(
      service.update('ECOM', { startDate: '2027-02-01' }, pm),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('isArchived true archives the project', async () => {
    const { service, calls } = makeUpdate(saved());
    await service.update('ECOM', { isArchived: true }, pm);
    expect(calls[1].params[6]).toBe(true);
  });

  it('isArchived false on an active project keeps it active', async () => {
    const { service, calls } = makeUpdate(saved());
    await service.update('ECOM', { isArchived: false }, pm);
    expect(calls[1].params[6]).toBe(false);
  });

  it('an archived project refuses edits with 409 PROJECT_ARCHIVED', async () => {
    const { service, calls } = makeUpdate(saved({ is_archived: true }));
    const err = await service.update('ECOM', { name: 'x' }, pm).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(code(err)).toBe('PROJECT_ARCHIVED');
    expect(calls).toHaveLength(1);
  });
});

describe('ProjectsService.assertProjectActive (BR-15)', () => {
  const run = (rows: object[]) =>
    new ProjectsService({
      query: vi.fn().mockResolvedValue(rows),
    } as unknown as DatabaseService).assertProjectActive('ecom');

  it('passes for an active project', async () => {
    await expect(run([{ is_archived: false }])).resolves.toBeUndefined();
  });
  it('409 PROJECT_ARCHIVED for an archived project', async () => {
    await expect(run([{ is_archived: true }])).rejects.toMatchObject({
      status: 409,
      response: { code: 'PROJECT_ARCHIVED' },
    });
  });
  it('404 for an unknown key', async () => {
    await expect(run([])).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('UpdateProjectDto', () => {
  const errorsOf = async (body: object) =>
    (await validate(plainToInstance(UpdateProjectDto, body))).map(
      (e) => e.property,
    );

  it('accepts an empty body and a partial body', async () => {
    expect(await errorsOf({})).toEqual([]);
    expect(await errorsOf({ endDate: '2027-01-22', isArchived: true })).toEqual(
      [],
    );
  });
  it.each([
    'name',
    'description',
    'objectives',
    'startDate',
    'endDate',
    'isArchived',
  ])('refuses null for %s', async (field) => {
    expect(await errorsOf({ [field]: null })).toContain(field);
  });
  it('refuses bad name, dates and isArchived', async () => {
    expect(await errorsOf({ name: '' })).toContain('name');
    expect(await errorsOf({ name: 'x'.repeat(121) })).toContain('name');
    expect(await errorsOf({ startDate: '2026-02-31' })).toContain('startDate');
    expect(await errorsOf({ endDate: 'soon' })).toContain('endDate');
    expect(await errorsOf({ isArchived: 'yes' })).toContain('isArchived');
  });
});

describe('ProjectsService.listCandidates (AGL-12)', () => {
  const project = {
    id: '1',
    key: 'ECOM',
    managerId: '7',
    isArchived: false,
  };
  const make = (rows: object[] = []) => {
    const query = vi.fn().mockResolvedValue(rows);
    const service = new ProjectsService({
      query,
    } as unknown as DatabaseService);
    return { service, query };
  };

  it('manager gets active non-members, mapped to name and email', async () => {
    const { service, query } = make([
      { id: '4', full_name: 'Ayesha', email: 'a@x.com', role: 'TEAM_MEMBER' },
    ]);
    const found = await service.listCandidates(project, { q: ' aye ' }, pm);
    expect(found).toEqual([
      { id: '4', name: 'Ayesha', email: 'a@x.com', role: 'TEAM_MEMBER' },
    ]);
    expect(query.mock.calls[0][1]).toEqual(['1', '%aye%']);
  });

  it('escapes LIKE wildcards in the search text', async () => {
    const { service, query } = make();
    await service.listCandidates(project, { q: '50%_' }, pm);
    expect(query.mock.calls[0][1]).toEqual(['1', '%50\\%\\_%']);
  });

  it('admin who is not the manager can search', async () => {
    const { service } = make();
    await expect(
      service.listCandidates(project, {}, { id: '1', role: 'ADMIN' }),
    ).resolves.toEqual([]);
  });

  it('another member gets 403 and nothing is read', async () => {
    const { service, query } = make();
    await expect(
      service.listCandidates(project, {}, member),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(query).not.toHaveBeenCalled();
  });
});
