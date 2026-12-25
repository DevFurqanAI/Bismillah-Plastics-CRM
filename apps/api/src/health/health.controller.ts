import { Controller, Get, Header } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
@Controller('health')
export class HealthController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async check() {
    const database = await this.database.status();
    // This endpoint reports API liveness and dependency readiness separately.
    return { status: database === 'unavailable' ? 'degraded' : 'ok', service: 'bismillah-api', database } as const;
  }
}
