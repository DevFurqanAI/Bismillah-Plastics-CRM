import { Injectable, type OnModuleDestroy } from '@nestjs/common';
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
    const value = process.env.DATABASE_URL?.trim();
    if (!value) return;
    let url: URL;
    try { url = new URL(value); }
    catch { throw new Error('Invalid DATABASE_URL configuration'); }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || !url.password || url.pathname.length < 2 || url.password === 'REPLACE_WITH_ENCODED_PASSWORD') {
      throw new Error('Invalid DATABASE_URL configuration');
    }
    this.client = createDatabaseClient(value);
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
