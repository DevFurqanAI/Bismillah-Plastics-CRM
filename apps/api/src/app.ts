import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { readEnvironment } from './config/environment.js';
import { requestContext } from './common/http/request-context.js';
import { ApiExceptionFilter } from './common/http/exception.filter.js';

export async function createApp() {
  const config = readEnvironment();
  const app = await NestFactory.create(AppModule, { abortOnError: false, logger: new ConsoleLogger({ json: true }) });
  try {
    app.use(requestContext);
    // Local HTTP only. Keep CSP enabled, but do not force HTTPS on loopback.
    app.use(helmet({ strictTransportSecurity: false, contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }));
    app.enableCors({ origin: [...config.allowedOrigins], credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'], allowedHeaders: ['Content-Type', 'Authorization', 'X-BP-Request'], exposedHeaders: ['X-Request-Id'] });
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new ApiExceptionFilter(app.get(HttpAdapterHost)));
    app.enableShutdownHooks();
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Bismillah Plastics CRM API').setVersion('1.0').addCookieAuth('bp_dev_session', { type: 'apiKey', in: 'cookie' }, 'session').setDescription('Local development API. Not a production deployment.').build());
    // JSON-only documentation: avoids relaxing CSP for interactive Swagger UI.
    SwaggerModule.setup('api/v1/docs', app, document, { ui: false, raw: ['json'] });
    return app;
  } catch (error) { await app.close(); throw error; }
}
