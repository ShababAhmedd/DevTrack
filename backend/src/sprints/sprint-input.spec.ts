import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  parseIssueKeys,
  parseNewSprint,
  parseSprintDates,
} from './sprint-input.js';

// The fields a refused body names.
function badFields(parse: () => unknown): string[] {
  try {
    parse();
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    const body = (e as BadRequestException).getResponse();
    expect(body).toMatchObject({ code: 'VALIDATION_FAILED' });
    return (body as { fields: string[] }).fields;
  }
  return [];
}

describe('parseNewSprint', () => {
  it('trims the name and goal; the goal may be left out', () => {
    expect(parseNewSprint({ name: ' S1 ', goal: ' Login ' })).toEqual({
      name: 'S1',
      goal: 'Login',
    });
    expect(parseNewSprint({ name: 'S1' })).toEqual({ name: 'S1', goal: '' });
    expect(parseNewSprint({ name: 'S1', goal: null }).goal).toBe('');
  });

  it('accepts the longest name and goal the columns hold', () => {
    const longest = { name: 'n'.repeat(80), goal: 'g'.repeat(255) };
    expect(parseNewSprint(longest)).toEqual(longest);
  });

  it.each([
    [{}, ['name']],
    [{ name: '   ' }, ['name']],
    [{ name: 7 }, ['name']],
    [{ name: 'n'.repeat(81), goal: 'g'.repeat(256) }, ['name', 'goal']],
    [{ name: 'S1', goal: 5 }, ['goal']],
  ])('refuses %j naming %j', (body, fields) => {
    expect(badFields(() => parseNewSprint(body))).toEqual(fields);
  });
});

describe('parseIssueKeys', () => {
  it('trims, ignores case and counts a repeated key once', () => {
    expect(
      parseIssueKeys({ issueKeys: ['ECOM-1', ' ecom-1', 'ECOM-2'] }),
    ).toEqual(['ECOM-1', 'ECOM-2']);
  });

  it.each([
    [undefined],
    ['ECOM-1'],
    [[]],
    [['ECOM-1', 2]],
    [['']],
    [Array.from({ length: 101 }, (_, i) => `ECOM-${i + 1}`)],
  ])('refuses %j', (issueKeys) => {
    expect(badFields(() => parseIssueKeys({ issueKeys }))).toEqual([
      'issueKeys',
    ]);
  });
});

describe('parseSprintDates', () => {
  it('accepts an end date one day after the start', () => {
    const dates = { startDate: '2027-02-28', endDate: '2027-03-01' };
    expect(parseSprintDates(dates)).toEqual(dates);
  });

  it.each([
    [{}, ['startDate', 'endDate']],
    [{ startDate: '2027-01-04' }, ['endDate']],
    [{ endDate: '2027-01-04' }, ['startDate']],
    [{ startDate: '2027-02-30', endDate: '2027-03-10' }, ['startDate']],
    [{ startDate: '2027-01-04', endDate: '2027-01-04' }, ['endDate']],
    [{ startDate: '2027-01-04', endDate: '2027-01-03' }, ['endDate']],
  ])('refuses %j naming %j', (body, fields) => {
    expect(badFields(() => parseSprintDates(body))).toEqual(fields);
  });
});
