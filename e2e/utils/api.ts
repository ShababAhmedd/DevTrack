// Shared by the feature tests that need signed-in users and their own test data.
// Import `test` from here, not from @playwright/test.
//
// - One sign-in per user per worker (login limit: 10 a minute per IP). The browser
//   context that signs in serves both the API calls and the screen.
// - Projects made here are archived when the worker ends, also after a failed test.
// - No traces, and API calls outside Playwright: both would keep secrets in the report.
import {
  expect,
  request,
  test as base,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { PASSWORD } from './users.ts';

export const USERS = {
  manager: 'rahim@devtrack.local', // Project Manager, creates and manages the test projects
  otherPm: 'sadia@devtrack.local', // Project Manager, member, not the manager
  member: 'karim@devtrack.local', // Team Member, member
  outsider: 'hasan@devtrack.local', // Team Member, never added to the test projects
  admin: 'admin@devtrack.local', // Admin, never added
};
export type Who = keyof typeof USERS;

// The only hosts these tests may create data on. frontend/vercel.json sends every
// other host to the production API.
const ALLOWED_HOSTS = [
  'localhost',
  '127.0.0.1',
  'devtrack4-staging.vercel.app',
  'devtrack-web-git-master-devtrack4.vercel.app',
];

interface Session {
  context: BrowserContext;
  token: string;
  id: string;
}

export interface Project {
  key: string;
  issues: string[]; // issue keys, in creation order
}

let browser: Browser;
let baseURL: string;
const sessions = new Map<Who, Session>();
const created: string[] = [];
const shared = new Map<string, Project>();

export const test = base.extend<
  { openAs: (who: Who) => Promise<Page> },
  { testData: void }
>({
  trace: ['off', { scope: 'worker' }],

  testData: [
    async ({ browser: workerBrowser }, use, workerInfo) => {
      browser = workerBrowser;
      baseURL = workerInfo.project.use.baseURL!;
      const host = new URL(baseURL).hostname;
      if (!ALLOWED_HOSTS.includes(host))
        throw new Error(`Refusing to create test data on ${host}`);

      await use();

      const failed: string[] = [];
      for (const key of created) {
        try {
          const sprints = await (
            await get('manager', `/projects/${key}/sprints`)
          ).json();
          for (const s of sprints.items ?? []) {
            if (s.status === 'ACTIVE')
              await post('manager', `/sprints/${s.id}/close`);
          }
          const res = await archive(key);
          // 409: a test already archived it.
          if (![200, 409].includes(res.status()))
            failed.push(`${key} (${res.status()})`);
        } catch (error) {
          failed.push(`${key} (${error})`);
        }
      }
      for (const s of sessions.values()) await s.context.close();
      if (failed.length)
        throw new Error(`Test projects not archived: ${failed.join(', ')}`);
    },
    { scope: 'worker', auto: true, timeout: 180_000 },
  ],

  // A new tab of that user, closed after the test.
  openAs: async ({}, use) => {
    const pages: Page[] = [];
    await use(async (who) => {
      const page = await (await session(who)).context.newPage();
      pages.push(page);
      return page;
    });
    for (const page of pages) await page.close();
  },
});

// Gives the running test or hook more time, for slow set-up on staging.
function allow(ms: number) {
  base.info().setTimeout(base.info().timeout + ms);
}

export async function session(who: Who): Promise<Session> {
  const known = sessions.get(who);
  if (known) return known;

  const password =
    process.env[`E2E_PASSWORD_${USERS[who].split('@')[0].toUpperCase()}`] ||
    process.env.E2E_PASSWORD ||
    PASSWORD;
  const context = await browser.newContext({ baseURL });
  context.setDefaultTimeout(15_000);
  // Through the API, so the password never shows in the report. The refresh cookie
  // lands in this context, which signs its pages in.
  const login = () =>
    context.request.post('/api/v1/auth/login', {
      data: { email: USERS[who], password },
    });
  let res = await login();
  if (res.status() === 429 && (await res.json()).code === 'RATE_LIMITED') {
    allow(90_000);
    await new Promise((r) => setTimeout(r, 61_000));
    res = await login();
  }
  // No other retry: wrong passwords count towards the account lockout.
  if (res.status() !== 200)
    throw new Error(`login ${USERS[who]}: ${res.status()} ${await res.text()}`);
  const body = await res.json();
  const signedIn = {
    context,
    token: body.accessToken as string,
    id: String(body.user.id),
  };
  sessions.set(who, signedIn);
  return signedIn;
}

// ---- API calls, paths under /api/v1 ----

export interface Reply {
  url(): string;
  status(): number;
  text(): Promise<string>;
  json(): Promise<any>;
}

// Node's fetch, not Playwright's request: when a Playwright request fails, its
// headers, with the token, are written into the HTML report.
async function send(
  who: Who,
  method: string,
  url: string,
  data?: object,
): Promise<Reply> {
  const { token } = await session(who);
  const res = await fetch(new URL(`/api/v1${url}`, baseURL), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(data && { 'Content-Type': 'application/json' }),
    },
    body: data && JSON.stringify(data),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  return {
    url: () => res.url,
    status: () => res.status,
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}
export const get = (who: Who, url: string) => send(who, 'GET', url);
export const post = (who: Who, url: string, data?: object) =>
  send(who, 'POST', url, data);
export const archive = (key: string) =>
  send('manager', 'PATCH', `/projects/${key}`, { isArchived: true });

// A call with no token.
export async function anonymousGet(url: string) {
  const context = await request.newContext({ baseURL });
  const res = await context.get(`/api/v1${url}`);
  return { status: res.status(), body: await res.json() };
}

// Checks the status, then returns the body.
export async function ok(response: Promise<Reply>, status = 200) {
  const res = await response;
  if (res.status() !== status)
    throw new Error(
      `${res.url()}: expected ${status}, got ${res.status()} ${await res.text()}`,
    );
  return res.json();
}

export async function refused(
  response: Promise<Reply>,
  status: number,
  code: string,
) {
  const body = await ok(response, status);
  expect(body.code).toBe(code);
  expect(body.items, 'a refusal must not carry data').toBeUndefined();
}

// ---- test data ----

export type NewIssue = Record<string, unknown> & {
  assignee?: 'member' | 'otherPm';
};

// A new project of the manager, with `member` and `otherPm` added. `issues` is a
// number of Tasks, or the bodies of the issues to create.
export async function newProject(
  issues: number | NewIssue[],
): Promise<Project> {
  const bodies: NewIssue[] =
    typeof issues === 'number'
      ? Array.from({ length: issues }, (_, n) => ({
          type: 'TASK',
          title: `Backlog item ${n + 1}`,
        }))
      : issues;
  allow(bodies.length * 2_000);

  let key = '';
  for (let attempt = 1; !key; attempt++) {
    const random = Array.from({ length: 8 }, () =>
      String.fromCharCode(65 + Math.floor(Math.random() * 26)),
    ).join('');
    const candidate = `QB${random}`;
    const res = await post('manager', '/projects', {
      key: candidate,
      name: `QA API test ${candidate}`,
      startDate: day(0),
      endDate: day(30),
    });
    if (res.status() === 409 && attempt < 5) continue; // key taken, try another
    expect(res.status(), await res.text()).toBe(201);
    key = candidate;
  }
  created.push(key);
  // Ids from the manager's search, so `member` and `otherPm` need no sign-in here.
  const ids = new Map<string, string>();
  for (const who of ['member', 'otherPm'] as const) {
    const q = encodeURIComponent(USERS[who]);
    const found = await ok(
      get('manager', `/projects/${key}/member-candidates?q=${q}`),
    );
    ids.set(who, String(found[0].id));
  }
  await ok(
    post('manager', `/projects/${key}/members`, {
      userIds: [...ids.values()],
    }),
  );
  const keys: string[] = [];
  for (const { assignee, ...body } of bodies) {
    const issue = await ok(
      post('manager', `/projects/${key}/issues`, {
        ...body,
        assigneeId: assignee && ids.get(assignee),
      }),
      201,
    );
    keys.push(issue.key);
  }
  return { key, issues: keys };
}

// A project made once per worker and used by several cases. Cases that use one
// must read its current state first: other cases change it.
export async function sharedProject(
  name: string,
  issues: number | NewIssue[],
): Promise<Project> {
  let project = shared.get(name);
  if (!project) {
    project = await newProject(issues);
    shared.set(name, project);
  }
  return project;
}

// YYYY-MM-DD, `offset` days from today.
export function day(offset: number) {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}
