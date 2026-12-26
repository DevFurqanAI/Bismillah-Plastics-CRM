// Writes the served OpenAPI document to a standalone openapi-v1.json at the repo root.
// Runs without a database: the document is built from controller metadata only.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NestFactory } from '@nestjs/core';
import { ConsoleLogger } from '@nestjs/common';
import { AppModule } from '../dist/app.module.js';
import { buildOpenApiDocument } from '../dist/app.js';

const target = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'openapi-v1.json');

// A missing DATABASE_URL is valid here; nothing in this script touches the database.
delete process.env.DATABASE_URL;

const app = await NestFactory.create(AppModule, { abortOnError: false, logger: new ConsoleLogger({ logLevels: ['warn', 'error'], json: true }) });
try {
  app.setGlobalPrefix('api/v1');
  await app.init();
  const document = buildOpenApiDocument(app);
  const paths = Object.keys(document.paths ?? {});
  const operations = paths.reduce((total, path) => total + Object.keys(document.paths[path]).length, 0);
  const undocumented = paths.flatMap(path => Object.entries(document.paths[path])
    .filter(([, operation]) => !operation.summary).map(([method]) => `${method.toUpperCase()} ${path}`));
  if (undocumented.length) {
    console.error(JSON.stringify({ event: 'openapi.incomplete', undocumented }));
    process.exitCode = 1;
  }
  writeFileSync(target, JSON.stringify(document, null, 2) + '\n');
  console.log(JSON.stringify({ event: 'openapi.exported', file: 'openapi-v1.json', paths: paths.length, operations }));
} finally {
  await app.close();
}
