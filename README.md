# DevTrack

[![CI](https://github.com/miubat/DevTrack/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/miubat/DevTrack/actions/workflows/ci.yml)

Agile Project & Issue Management System. Requirements are in the SRS.

| Folder                | What it is           | Runs on               |
| --------------------- | -------------------- | --------------------- |
| [backend](backend/)   | NestJS API           | http://localhost:3000 |
| [frontend](frontend/) | React + Vite web app | http://localhost:5173 |

## Prerequisites

- Node.js 20 or newer (`node -v`)
- npm 10 or newer (`npm -v`)
- Git (`git --version`)

A database is not needed yet.

## Setup

Clone the repository:

```bash
git clone https://github.com/miubat/DevTrack.git DevTrack
cd DevTrack
```

Open two terminals.

**Terminal 1: backend**

```bash
cd backend
npm install
cp .env.example .env
npm run start:dev
```

**Terminal 2: frontend**

```bash
cd frontend
npm install
cp .env.example .env
npm run dev
```

On Windows PowerShell, use `Copy-Item .env.example .env` instead of `cp`.

The default values in `.env.example` work as they are. You do not need to edit your `.env` files.

## Check it works

- http://localhost:5173 shows the DevTrack home page.
- http://localhost:5173/anything shows the "not found" page.
- http://localhost:3000 shows `Hello World!`.

The backend may print a `WARN` about empty `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET`. This is safe to ignore.

## Before you open a pull request

Run these in each folder and make sure they pass.

Backend (`backend/`):

```bash
npm run lint
npm run format:check
npm test
npm run build
```

Frontend (`frontend/`):

```bash
npm run lint
npm run format:check
npm run build
```

The frontend has no tests yet, so it has no `npm test`.

## API tests

The API tests (`backend/test/*.e2e-spec.ts`) start the real backend and call it with [Supertest](https://github.com/ladjs/supertest). They use a separate database, `devtrack_test`, so your dev data is safe. CI runs them in the `api-tests` job.

First time only:

```bash
cd db
npm run db:test:setup
cd ../backend
cp .env.test.example .env.test
```

Run the tests (in `backend/`):

```bash
npm run test:e2e
```

To get fresh test data again, run `npm run db:test:setup` in `db/` again.

The tests refuse to run if the database name does not end with `_test`. Helpers for new tests are in `backend/test/utils/`: `createTestApp()` starts the app, `loginAs(app, SEED_USERS.admin)` logs in and returns the access token and refresh cookie.

## Branches

Create a branch from `master`, then open a pull request to `master`. Name it by type:

| Prefix     | Use for                                         | Example                               |
| ---------- | ----------------------------------------------- | ------------------------------------- |
| `feature/` | App code (frontend, backend, database)          | `feature/AGL-05.1-login-form`         |
| `docs/`    | Documents: test cases, test plan, RTM, diagrams | `docs/AGL-05.4-login-test-cases`      |
| `test/`    | Test automation: Playwright, API test suites    | `test/AGL-33.1-playwright-setup`      |
| `fix/`     | Bug fixes                                       | `fix/BUG-AGL-06.1-01`                 |
| `chore/`   | Setup and upkeep: CI, deployment, config        | `chore/AGL-09-remove-deploy-workflow` |

A release uses a `release/` branch instead, for example `release/sprint-3`. The Release Master makes it from `master`, without the PRs that are not part of the release, and opens a pull request to `main` (production). After the merge and a check of production, delete the branch.

## Troubleshooting

| Problem                            | Fix                                                                                                                                                                                                                   |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node -v` is below 20              | Install the current LTS from https://nodejs.org and reopen the terminal.                                                                                                                                              |
| `EADDRINUSE` / port already in use | Stop the other program using the port, or change the port: set `PORT` in `backend/.env` (for example `PORT=3001`) and set `VITE_API_URL` in `frontend/.env` to the same port (`http://localhost:3001`). Restart both. |
| `npm install` fails                | Delete the `node_modules` folder and run `npm install` again.                                                                                                                                                         |
| Changed `.env` but nothing changed | Stop the dev server (Ctrl+C) and start it again.                                                                                                                                                                      |
