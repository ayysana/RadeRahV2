import "reflect-metadata";
import { config as loadDotenv } from "dotenv";
import { NestFactory } from "@nestjs/core";
import { Logger } from "nestjs-pino";
import { API_PREFIX, API_VERSION } from "@raderah/shared";
import { AppModule } from "./app.module.js";
import { configureHttp } from "./app.setup.js";
import { GlobalExceptionFilter } from "./common/exception.filter.js";
import { AppConfigService, validateEnv } from "./config/index.js";

/**
 * Fail fast on configuration: the process must never start half-configured. `.env` is only loaded
 * outside production (production gets its environment from the orchestrator).
 */
function assertValidEnvironment(): void {
  if (process.env.NODE_ENV !== "production") loadDotenv({ quiet: true });
  try {
    validateEnv({ ...process.env });
  } catch (err) {
    console.error(`RadeRah API refused to start:\n${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
}

async function bootstrap(): Promise<void> {
  assertValidEnvironment();

  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get(AppConfigService);
  const logger = app.get(Logger);
  app.useLogger(logger);
  app.flushLogs();

  configureHttp(app, config);
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.enableShutdownHooks(); // SIGTERM → module destroy hooks (DB pool closes, in-flight requests finish)

  await app.listen(config.port, config.host);
  logger.log(
    `API listening on http://${config.host}:${config.port}/${API_PREFIX}/${API_VERSION} [${config.nodeEnv}]`,
  );
}

bootstrap().catch((err: unknown) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : err);
  process.exit(1);
});
