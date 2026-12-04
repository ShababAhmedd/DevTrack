import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';

// On Vercel (VERCEL is set) the platform imports this file and sends every
// request to the default export. Its app.listen() never finishes there, so the
// app is only initialised and the Express handler is exported (AGL-09).
// Everywhere else (local dev, CI, Docker) the app listens on PORT as before.
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  if (process.env.VERCEL) {
    await app.init();
    return app.getHttpAdapter().getInstance();
  }
  await app.listen(process.env.PORT ?? 3000);
  return undefined;
}

export default await bootstrap();
