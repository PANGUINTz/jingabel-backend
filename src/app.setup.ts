import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { SWAGGER_PATH, setupSwagger } from './common/swagger/swagger.setup.js';
import { API_PREFIX } from './config/api.js';
import { Env } from './config/env.js';

// Shared by main.ts and the e2e tests so both run the same HTTP pipeline.
export function setupApp(app: INestApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  app.setGlobalPrefix(API_PREFIX);
  (app as NestExpressApplication).set(
    'trust proxy',
    config.get('TRUST_PROXY_HOPS', { infer: true }),
  );
  const isProduction = config.get('NODE_ENV', { infer: true }) === 'production';
  app.use(securityHeaders(isProduction));
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableCors({
    // CORS_ORIGIN is a comma-separated list of frontend origins.
    origin: config
      .get('CORS_ORIGIN', { infer: true })
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    credentials: true,
  });

  const swaggerEnabled =
    config.get('SWAGGER_ENABLED', { infer: true }) ?? !isProduction;
  if (swaggerEnabled) setupSwagger(app);
}

// The API only answers with data, so nothing in a response may load or run
// anything. Swagger UI is a real page and gets just what it needs.
function securityHeaders(isProduction: boolean) {
  const options = (directives: Record<string, string[]>) =>
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives },
      // Over plain http (development) it would do nothing or lock people out.
      strictTransportSecurity: isProduction && {
        maxAge: 31_536_000,
        includeSubDomains: false,
      },
      xFrameOptions: { action: 'deny' },
    });
  const api = options({
    defaultSrc: ["'none'"],
    baseUri: ["'none'"],
    formAction: ["'none'"],
    frameAncestors: ["'none'"],
  });
  const docs = options({
    defaultSrc: ["'self'"],
    baseUri: ["'self'"],
    frameAncestors: ["'none'"],
    imgSrc: ["'self'", 'data:'],
    objectSrc: ["'none'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
  });
  return (req: Request, res: Response, next: NextFunction) =>
    (req.path.startsWith(`/${SWAGGER_PATH.replace(/^\//, '')}`) ? docs : api)(
      req,
      res,
      next,
    );
}
