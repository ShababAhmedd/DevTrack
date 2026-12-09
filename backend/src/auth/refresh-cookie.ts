import type { Response } from 'express';
import type { SessionTokens } from './session.service.js';

export const REFRESH_COOKIE = 'refresh_token';

// Sent only to the auth routes (login, refresh, logout) under the API prefix.
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

// The refresh token cookie, set by login, refresh and the password change.
export function setRefreshCookie(res: Response, tokens: SessionTokens): void {
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    expires: tokens.refreshExpiresAt,
  });
}
