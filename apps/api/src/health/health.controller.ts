import { Public } from '../auth/access.decorators.js';
import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DatabaseService } from '../database/database.service.js';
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
}
