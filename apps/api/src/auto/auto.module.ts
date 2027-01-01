import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { AutoTopicsController, PublicAutoTopicsController } from "./auto-topics.controller.js";
import { AutoTopicsService } from "./auto-topics.service.js";

/** «دوره‌های تخصصی خودرو» — public list + staff management. */
@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [PublicAutoTopicsController, AutoTopicsController],
  providers: [AutoTopicsService],
  exports: [AutoTopicsService],
})
export class AutoModule {}
