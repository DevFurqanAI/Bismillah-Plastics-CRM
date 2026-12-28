import { ApiError } from '../common/http/api-error.js';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { readDatabaseUrl } from '../config/environment.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

/// The newest migration in prisma/migrations; a test keeps the two in step.
export const REQUIRED_MIGRATION = '20261228020000_product_variants';
export type DatabaseStatus = 'not-configured' | 'ready' | 'unavailable';

/// Per-statement and connection budgets.
///
/// Two seconds is right for a database on loopback and far too tight for a
/// managed one across a network, where the round trip alone can approach it.
/// Rather than pick one number for both, the defaults stay strict locally and
/// relax in production, and either can be overridden for an unusually distant
/// database. The posting transaction raises its own statement timeout further
/// while it holds the advisory lock — see POSTING_TIMEOUT_MS.
function budget(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 100 || value > 120000) throw new Error(`Invalid ${key} configuration`);
  return value;
}

export function databaseBudgets(env: NodeJS.ProcessEnv = process.env) {
  const remote = (env.NODE_ENV ?? 'development') === 'production';
  return {
    connectionTimeoutMillis: budget(env, 'DB_CONNECT_TIMEOUT_MS', remote ? 10000 : 2000),
    statementTimeoutMillis: budget(env, 'DB_STATEMENT_TIMEOUT_MS', remote ? 15000 : 2000),
  };
}

export function createDatabaseClient(connectionString: string, env: NodeJS.ProcessEnv = process.env): PrismaClient {
  const { connectionTimeoutMillis, statementTimeoutMillis } = databaseBudgets(env);
  return new PrismaClient({ adapter: new PrismaPg({
    connectionString,
    connectionTimeoutMillis,
    statement_timeout: statementTimeoutMillis,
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

  /// Whether the newest migration this build relies on has been applied.
  async migrated(): Promise<boolean> {
    if (!this.client) return false;
    try {
      const rows = await this.client.$queryRaw<unknown[]>`SELECT 1 FROM "_prisma_migrations"
        WHERE migration_name = ${REQUIRED_MIGRATION} AND finished_at IS NOT NULL AND rolled_back_at IS NULL`;
      return rows.length > 0;
    } catch { return false; }
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.$disconnect();
  }
}
