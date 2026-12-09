import cookieParser from 'cookie-parser';
import {
  INestApplication,
  RequestMethod,
  ValidationPipe,
} from '@nestjs/common';

// SRS §5.3: every API route lives under /api/v1, so API paths never clash with
// app pages such as /admin/users or /projects. GET / stays at the root as the
// liveness check used by CI and Vercel.
export const API_PREFIX = 'api/v1';

// App-wide settings. Used by main.ts and by the API tests,
// so the tests run the app exactly like the real server.
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix(API_PREFIX, {
    exclude: [{ path: '/', method: RequestMethod.GET }],
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
  app.use(cookieParser());
}
