import { describe, expect, it, vi } from 'vitest';
import {
  recordIssueChanges,
  type TrackedIssueFields,
  type TxQuery,
} from './activity.js';

// A fake transaction query: answers the name look-ups and keeps the inserts.
function fakeQuery() {
  const inserts: unknown[][] = [];
  const query = vi.fn(async (text: string, params: unknown[] = []) => {
    if (text.includes('FROM users')) {
      return [
        { full_name: params[0] === '14' ? 'Karim Hossain' : 'Nila Akter' },
      ];
    }
    if (text.includes('FROM sprints')) {
      return [{ name: `Sprint ${String(params[0])}` }];
    }
    inserts.push(params);
    return [];
  }) as unknown as TxQuery;
  return { query, inserts };
}

const base: TrackedIssueFields = {
  assigneeId: null,
  status: 'TO_DO',
  priority: 'MEDIUM',
  storyPoints: null,
  sprintId: null,
};
const ids = { projectId: '1', issueId: '101', actorId: '7' };

// The fields of each insert: [project, type, entity, actor, action, field, old, new]
const rowsOf = (inserts: unknown[][]) => inserts.map((p) => p.slice(5));

describe('recordIssueChanges (FR-ACT-01)', () => {
  it('writes nothing when no tracked field changed', async () => {
    const { query, inserts } = fakeQuery();
    const n = await recordIssueChanges(query, {
      ...ids,
      before: base,
      after: { ...base },
    });
    expect(n).toBe(0);
    expect(inserts).toEqual([]);
  });

  it('writes one FIELD_CHANGED row per changed field, names as values', async () => {
    const { query, inserts } = fakeQuery();
    const n = await recordIssueChanges(query, {
      ...ids,
      before: base,
      after: {
        assigneeId: '14',
        status: 'IN_PROGRESS',
        priority: 'HIGH',
        storyPoints: 5,
        sprintId: '3',
      },
    });

    expect(n).toBe(5);
    expect(
      inserts.every((p) => p[1] === 'ISSUE' && p[4] === 'FIELD_CHANGED'),
    ).toBe(true);
    expect(
      inserts.every((p) => p[0] === '1' && p[2] === '101' && p[3] === '7'),
    ).toBe(true);
    expect(rowsOf(inserts)).toEqual([
      ['assignee', null, 'Karim Hossain'],
      ['status', 'TO_DO', 'IN_PROGRESS'],
      ['priority', 'MEDIUM', 'HIGH'],
      ['story_points', null, '5'],
      ['sprint', null, 'Sprint 3'],
    ]);
  });

  it('records a reassignment with both names (FR-ISS-04)', async () => {
    const { query, inserts } = fakeQuery();
    await recordIssueChanges(query, {
      ...ids,
      before: { ...base, assigneeId: '14' },
      after: { ...base, assigneeId: '15' },
    });
    expect(rowsOf(inserts)).toEqual([
      ['assignee', 'Karim Hossain', 'Nila Akter'],
    ]);
  });

  it('records removal from a sprint and clearing points as empty new values', async () => {
    const { query, inserts } = fakeQuery();
    await recordIssueChanges(query, {
      ...ids,
      before: { ...base, sprintId: '3', storyPoints: 8 },
      after: base,
    });
    expect(rowsOf(inserts)).toEqual([
      ['story_points', '8', null],
      ['sprint', 'Sprint 3', null],
    ]);
  });
});
