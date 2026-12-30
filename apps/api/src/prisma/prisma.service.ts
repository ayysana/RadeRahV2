import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { AppConfigService } from "../config/index.js";

export type TransactionClient = Prisma.TransactionClient;

/** Transaction helper: run `fn` atomically with sane limits (interactive transactions). */
export interface TxOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  /** ms the transaction may run after acquiring the lock (default 15s) */
  timeout?: number;
  /** ms to wait for a connection/lock slot (default 5s) */
  maxWait?: number;
}

/**
 * PrismaClient bound to PostgreSQL through the official pg driver adapter (Prisma 7, Rust-free).
 * Pooling is configured here, once; services receive this class via DI and use `this.transaction()`
 * for multi-statement business operations so they are atomic and race-free.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(config: AppConfigService) {
    super({
      adapter: new PrismaPg({
        connectionString: config.databaseUrl,
        max: config.databasePoolMax,
        idleTimeoutMillis: 10_000,
        connectionTimeoutMillis: 5_000,
        application_name: "raderah-api",
        statement_timeout: config.statementTimeoutMs,
        query_timeout: config.queryTimeoutMs,
      }),
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Atomic unit of work. Retries serialization/deadlock failures once for interactive transactions
   * under the default READ COMMITTED isolation; use SERIALIZABLE where business rules need it.
   */
  async transaction<T>(fn: (tx: TransactionClient) => Promise<T>, options: TxOptions = {}): Promise<T> {
    const run = () =>
      this.$transaction(fn, {
        isolationLevel: options.isolationLevel ?? Prisma.TransactionIsolationLevel.ReadCommitted,
        timeout: options.timeout ?? 15_000,
        maxWait: options.maxWait ?? 5_000,
      });
    try {
      return await run();
    } catch (e) {
      if (isTransientRetryable(e)) return await run();
      throw e;
    }
  }

  /** Low-level connectivity probe used by readiness (cheap, no table access). */
  async ping(): Promise<boolean> {
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }
}

// serialization_failure / deadlock_detected arrive from the pg driver as raw SQLSTATEs and from
// Prisma as P2034 — both spellings mean "retry once"; keying only on the raw codes made the retry
// below fire only for the driver-shaped errors (i.e. in practice never).
const TRANSIENT_CODES = new Set(["40001", "40P01", "P2034"]);
const isTransientRetryable = (e: unknown): boolean =>
  typeof e === "object" && e !== null && TRANSIENT_CODES.has(String((e as { code?: string }).code));
