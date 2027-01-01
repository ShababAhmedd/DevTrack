// Product backlog calls and test data, on top of utils/api.ts.
import { get, ok, post, sharedProject, type Who } from './api.ts';

export type Position = 'beforeKey' | 'afterKey';

export interface BacklogPage {
  items: { key: string; status: string }[];
  total: number;
  page: number;
  size: number;
}

export const backlog = (
  who: Who,
  key: string,
  query = '',
): Promise<BacklogPage> => ok(get(who, `/projects/${key}/backlog${query}`));
export const keys = (page: BacklogPage) => page.items.map((i) => i.key);
// The keys in backlog order (up to 100).
export const order = async (key: string, who: Who = 'manager') =>
  keys(await backlog(who, key, '?size=100'));
export const rank = (
  who: Who,
  key: string,
  body: { issueKey: string } & Partial<Record<Position, string>>,
) => post(who, `/projects/${key}/backlog/rank`, body);

// The order expected after a move.
export function moved(
  list: string[],
  issue: string,
  position: Position,
  target: string,
) {
  const rest = list.filter((k) => k !== issue);
  rest.splice(
    rest.indexOf(target) + (position === 'afterKey' ? 1 : 0),
    0,
    issue,
  );
  return rest;
}

// Project P of the manual cases: 6 issues, the first a High, 5 point Bug of Karim.
export const projectP = () =>
  sharedProject('P', [
    {
      type: 'BUG',
      title: 'Backlog item B1',
      priority: 'HIGH',
      storyPoints: 5,
      assignee: 'member',
      environment: 'test',
      stepsToReproduce: 'test',
      expectedResult: 'test',
      actualResult: 'test',
      severity: 'MINOR',
    },
    ...[2, 3, 4, 5, 6].map((n) => ({
      type: 'TASK',
      title: `Backlog item B${n}`,
      priority: 'MEDIUM',
    })),
  ]);

// Project L of the manual cases: 30 issues, more than one page of the screen.
export const projectL = () => sharedProject('L', 30);
