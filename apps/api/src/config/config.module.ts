import { Global, Module } from "@nestjs/common";
import { ConfigModule as NestConfigModule } from "@nestjs/config";
import { AppConfigService } from "./app-config.service.js";
import { validateEnv } from "./env.js";

/**
 * Loads `.env` (apps/api/.env) and the process environment, then validates the whole shape at boot.
 * A single invalid or insecure production value stops the process before it listens.
 * Exposes Nest's ConfigService (for secrets that must not be logged) and the typed AppConfigService.
 */
@Global()
@Module({
  imports: [
    NestConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      ignoreEnvFile: process.env.NODE_ENV === "production",
      validate: (raw: Record<string, unknown>) => validateEnv(raw),
    }),
  ],
  providers: [AppConfigService],
  exports: [NestConfigModule, AppConfigService],
})
export class ConfigModule {}
