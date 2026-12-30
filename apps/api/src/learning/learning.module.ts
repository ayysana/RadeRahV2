import { Module } from "@nestjs/common";
import { LearningAdminController } from "./learning.admin.controller.js";
import { LearningController } from "./learning.controller.js";
import { LearningService } from "./learning.service.js";

/** Phase 2: enrolment, progress, reviews (student + moderation) and the dashboard overview. */
@Module({
  controllers: [LearningController, LearningAdminController],
  providers: [LearningService],
  exports: [LearningService],
})
export class LearningModule {}
