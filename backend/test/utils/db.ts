import { INestApplication } from '@nestjs/common';
import { DatabaseService } from '../../src/database/database.service.js';
import { Pool, type QueryResultRow } from 'pg';

// Direct database access for test setup and clean-up.
export function testDb(app: INestApplication): DatabaseService {
  return app.get(DatabaseService);
}

// Failed logins can lock a seed user (5 in 15 minutes) and break other tests.
// Call this in afterAll of any file that sends wrong passwords.
export async function clearFailedLogins(app: INestApplication): Promise<void> {
  await testDb(app).query('DELETE FROM failed_logins');
}

// Turns a user on or off (users.is_active).
export async function setUserActive(
  app: INestApplication,
  email: string,
  active: boolean,
): Promise<void> {
  await testDb(app).query(
    'UPDATE users SET is_active = $1 WHERE lower(email) = lower($2)',
    [active, email],
  );
}

// A second connection for test clean-up only. The app user (devtrack_app) may not
// delete from activities (append-only, SRS BR), so a test that makes activity rows
// removes them with the owner login from TEST_ADMIN_DATABASE_URL. Without that
// variable it uses DATABASE_URL, which is the owner when you run tests locally.
// Never use it to call the API or to check what the app is allowed to do.
export interface AdminDb {
  query<T extends QueryResultRow = any>(
    text: string,
    params?: unknown[],
  ): Promise<T[]>;
  end(): Promise<void>;
}

export function createAdminDb(): AdminDb {
  const raw = process.env.TEST_ADMIN_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!raw) {
    throw new Error(
      'Set TEST_ADMIN_DATABASE_URL or DATABASE_URL for the test clean-up.',
    );
  }
  const url = new URL(raw);
  url.searchParams.delete('schema'); // pg does not know this Prisma option
  const pool = new Pool({ connectionString: url.toString() });
  return {
    query: async (text, params = []) => (await pool.query(text, params)).rows,
    end: () => pool.end(),
  };
}
