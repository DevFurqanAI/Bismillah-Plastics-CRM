import { ApiError } from '../common/http/api-error.js';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { readDatabaseUrl } from '../config/environment.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

export type DatabaseStatus = 'not-configured' | 'ready' | 'unavailable';

export function createDatabaseClient(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({
    connectionString,
    connectionTimeoutMillis: 2000,
    statement_timeout: 2000,
    max: 5,
  }) });
}

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly client: PrismaClient | undefined;

  constructor() {
    const value = readDatabaseUrl();
    if (!value) return;
    this.client = createDatabaseClient(value);
  }

  requireClient(): PrismaClient {
    if (!this.client) throw new ApiError('DATABASE_UNAVAILABLE', 'Database temporarily unavailable.', 503);
    return this.client;
  }

  async status(): Promise<DatabaseStatus> {
    if (!this.client) return 'not-configured';
    try {
      // Verify that the migrated table is readable, not just that a socket is open.
      await this.client.foundationProbe.findFirst({ select: { id: true } });
      return 'ready';
    } catch {
      // Never expose connection strings or database diagnostics in a public response.
      return 'unavailable';
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.$disconnect();
  }
}
