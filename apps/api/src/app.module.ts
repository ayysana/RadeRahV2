import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_PIPE } from "@nestjs/core";
import { AuditModule } from "./audit/index.js";
import { AuthGuard, AuthModule, OriginGuard } from "./auth/index.js";
import { GlobalExceptionFilter, ZodValidationPipe } from "./common/index.js";
import { ConfigModule } from "./config/config.module.js";
import { CryptoModule } from "./crypto/crypto.module.js";
import { HealthModule } from "./health/health.module.js";
import { LoggingModule } from "./logging/logging.module.js";
import { MailModule } from "./mail/mail.module.js";
import { PrismaModule } from "./prisma/prisma.module.js";
import { RateLimitModule } from "./ratelimit/ratelimit.module.js";
import { SettingsModule } from "./settings/settings.module.js";
import { SmsModule } from "./sms/sms.module.js";
import { UsersModule } from "./users/users.module.js";
import { CatalogModule } from "./catalog/catalog.module.js";
import { ContentModule } from "./content/content.module.js";
import { LearningModule } from "./learning/learning.module.js";
import { SpotPlayerModule } from "./spotplayer/index.js";
import { StorageModule } from "./storage/index.js";
import { LibraryModule } from "./library/index.js";
import { BillingModule } from "./billing/index.js";
import { NotificationsModule } from "./notifications/index.js";
import { MaintenanceModule } from "./maintenance/index.js";
import { AutoModule } from "./auto/index.js";

/**
 * Application composition root. Cross-cutting concerns are registered globally here:
 * request validation (zod pipe), the standard exception → error-envelope filter, and the two
 * global guards — origin validation first, then authentication/authorization/CSRF (secure by
 * default: every route needs a session unless it is explicitly marked @Public).
 */
@Module({
  imports: [
    ConfigModule,
    LoggingModule,
    CryptoModule,
    PrismaModule,
    RateLimitModule,
    SmsModule,
    MailModule,
    AuditModule,
    SettingsModule,
    UsersModule,
    AuthModule,
    CatalogModule,
    ContentModule,
    LearningModule,
    SpotPlayerModule,
    StorageModule,
    LibraryModule,
    AutoModule,
    BillingModule,
    NotificationsModule,
    HealthModule,
    MaintenanceModule,
  ],
  providers: [
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
