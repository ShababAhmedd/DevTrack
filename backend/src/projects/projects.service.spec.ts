import { ConflictException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import type { DatabaseService } from '../database/database.service.js';
import { CreateProjectDto } from './dto/create-project.dto.js';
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
