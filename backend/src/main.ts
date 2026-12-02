import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  await app.listen(process.env.PORT ?? 3000);
}
// Not awaited: Vercel runs this file as its NestJS entry point, and a
// top-level await keeps it from seeing the app start (init timeout, AGL-09).
void bootstrap();
