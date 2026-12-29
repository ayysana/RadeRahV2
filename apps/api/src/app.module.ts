import { Module } from "@nestjs/common";
import { APP_FILTER, APP_PIPE } from "@nestjs/core";
import { GlobalExceptionFilter, ZodValidationPipe } from "./common/index.js";
import { ConfigModule } from "./config/config.module.js";
import { PrismaModule } from "./prisma/prisma.module.js";
import { SettingsModule } from "./settings/settings.module.js";
import { LoggingModule } from "./logging/logging.module.js";
import { HealthModule } from "./health/health.module.js";

/**
 * Application composition root. Cross-cutting concerns are registered globally here:
 * request validation (zod pipe) and the standard exception → error-envelope filter.
 */
@Module({
  imports: [ConfigModule, LoggingModule, PrismaModule, SettingsModule, HealthModule],
  providers: [
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule {}
