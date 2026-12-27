import { Public } from '../auth/access.decorators.js';
import { Controller, Get, Header, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { readMfaKey } from '../auth/mfa-crypto.js';
import { ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { DatabaseService } from '../database/database.service.js';
const readiness = { type: 'object', required: ['status', 'checks'], properties: {
  status: { type: 'string', enum: ['ready', 'not-ready'] },
  checks: { type: 'object', required: ['database', 'schema', 'authentication'], properties: {
    database: { type: 'boolean' }, schema: { type: 'boolean' }, authentication: { type: 'boolean' } } },
} };
@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly database: DatabaseService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'API liveness and database readiness' })
  @ApiOkResponse({ schema: { type: 'object', required: ['status', 'service', 'database'], properties: { status: { type: 'string', enum: ['ok', 'degraded'] }, service: { type: 'string', enum: ['bismillah-api'] }, database: { type: 'string', enum: ['not-configured', 'ready', 'unavailable'] } } } })
  @Header('Cache-Control', 'no-store')
  async check() {
    const database = await this.database.status();
    // This endpoint reports API liveness and dependency readiness separately.
    return { status: database === 'unavailable' ? 'degraded' : 'ok', service: 'bismillah-api', database } as const;
  }

  /// Fails with 503 unless requests can actually be served: database reachable,
  /// this build's migrations applied, and the MFA key usable. Says which check
  /// failed and nothing about why; the reason belongs in the server log.
  @Public()
  @Get('ready')
  @ApiOperation({ summary: 'Readiness for traffic: database, applied migrations and authentication configuration' })
  @ApiOkResponse({ schema: readiness as never }) @ApiServiceUnavailableResponse({ schema: readiness as never })
  @Header('Cache-Control', 'no-store')
  async ready(@Res({ passthrough: true }) response: ServerResponse) {
    const database = await this.database.status() === 'ready';
    const schema = database && await this.database.migrated();
    let authentication = true;
    try { readMfaKey(); } catch { authentication = false; }
    const ready = database && schema && authentication;
    response.statusCode = ready ? 200 : 503;
    return { status: ready ? 'ready' : 'not-ready', checks: { database, schema, authentication } } as const;
  }
}
