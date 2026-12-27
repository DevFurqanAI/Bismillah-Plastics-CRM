import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { readEnvironment } from './config/environment.js';
import { requestContext } from './common/http/request-context.js';
import { ApiExceptionFilter } from './common/http/exception.filter.js';
import { COOKIE_NAME } from './auth/session.js';

// OpenAPI 3.1 so the Zod-derived request schemas (JSON Schema draft 2020-12) stay valid
// as published, without a lossy downgrade for client generators.
export function buildOpenApiDocument(app: Parameters<typeof SwaggerModule.createDocument>[0]) {
  return SwaggerModule.createDocument(app, new DocumentBuilder()
    .setTitle('Bismillah Plastics CRM API')
    .setVersion('1.0')
    .setOpenAPIVersion('3.1.0')
    .addServer('http://127.0.0.1:4000', 'Local development (web browser on the same machine)')
    .addServer('http://10.0.2.2:4000', 'Android emulator loopback to the development host')
    .addCookieAuth(COOKIE_NAME, { type: 'apiKey', in: 'cookie' }, 'session')
    .addBearerAuth({ type: 'http', scheme: 'bearer',
      description: 'Native clients: send the token from /auth/mfa/verify as "Authorization: Bearer <token>", and X-BP-Client: native on every request.' }, 'bearer')
    .setDescription([
      'Local development API for the Bismillah Plastics CRM. Not a production deployment.',
      '',
      'Conventions:',
      '- Responses are enveloped: `{ data }` for a record, `{ data, meta }` for a page.',
      '- Errors are enveloped: `{ error: { code, message, requestId, fieldErrors? } }`.',
      '- Money is an exact decimal string in PKR (for example "1234.50"); never parse it as a float.',
      '- Business dates are `YYYY-MM-DD` in the Asia/Karachi business day. Timestamps are UTC ISO-8601.',
      '- Writes that move money or stock require a client-generated `requestId` (UUID v4) and are',
      '  safely replayable with the same key and body.',
      '- A lost reply is settled by resending the same body with the same `requestId`, or by asking',
      '  `GET /api/v1/erp/requests/{requestId}` what became of it.',
      '- Browser clients authenticate with the session cookie and must send `Origin` and `X-BP-Request: 1`',
      '  on writes. Native clients authenticate with a bearer token and must send `X-BP-Client: native`.',
      '  Sending both credentials is refused with 400 AMBIGUOUS_CREDENTIALS.',
      '- 403 PASSWORD_CHANGE_REQUIRED means the account holds a temporary password: only',
      '  `/auth/me`, `/auth/password/change` and `/auth/logout` work until it is changed.',
    ].join('\n'))
    .build());
}

export async function createApp() {
  const config = readEnvironment();
  const app = await NestFactory.create(AppModule, { abortOnError: false, logger: new ConsoleLogger({ json: true }) });
  try {
    app.getHttpAdapter().getInstance().set('trust proxy', config.proxyHops);
    app.use(requestContext);
    // Loopback development is plain HTTP, so HSTS and upgrade-insecure-requests
    // are disabled there: both would instruct the browser to retry over a TLS
    // port nothing is listening on. Production is served over TLS and gets them.
    const tls = config.mode === 'production';
    app.use(helmet(tls
      ? { strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: true } }
      : { strictTransportSecurity: false, contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }));
    app.enableCors({ origin: [...config.allowedOrigins], credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'], allowedHeaders: ['Content-Type', 'Authorization', 'X-BP-Request', 'X-BP-Features'], exposedHeaders: ['X-Request-Id'] });
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new ApiExceptionFilter(app.get(HttpAdapterHost)));
    app.enableShutdownHooks();
    const document = buildOpenApiDocument(app);
    // JSON-only documentation: avoids relaxing CSP for interactive Swagger UI.
    SwaggerModule.setup('api/v1/docs', app, document, { ui: false, raw: ['json'] });
    return app;
  } catch (error) { await app.close(); throw error; }
}
