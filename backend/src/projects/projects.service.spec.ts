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
