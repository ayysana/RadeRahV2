import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import {
  enrollmentQuerySchema,
  enrollmentStatusSchema,
  manualEnrollSchema,
  reviewModerateSchema,
  reviewQuerySchema,
  type EnrollmentQuery,
  type EnrollmentStatusInput,
  type ReviewModerateInput,
  type ReviewQuery,
} from "@raderah/shared";
import {
  AuthRequest,
  CurrentUser,
  RequirePermission,
  requestInfo,
  type PrincipalUser,
  type RequestWithAuth,
} from "../auth/principal.js";
import { ok, zodPipe } from "../common/index.js";
import { LearningService } from "./learning.service.js";

const idParamsSchema = z.object({ id: z.string().trim().min(1).max(26) });

/** Staff administration of enrolments and review moderation (permissions per route). */
@Controller("admin")
export class LearningAdminController {
  constructor(private readonly learning: LearningService) {}

  @Get("enrollments")
  @RequirePermission("enrollments.manage")
  async enrollments(@Query(zodPipe(enrollmentQuerySchema)) query: EnrollmentQuery) {
    const { items, meta } = await this.learning.listEnrollments(query);
    return ok(items, meta);
  }

  @HttpCode(200)
  @Post("enrollments")
  @RequirePermission("enrollments.manage")
  async manualEnroll(
    @Body(zodPipe(manualEnrollSchema)) body: { userId: string; courseId: string },
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.learning.manualEnroll(body.userId, body.courseId, actor, requestInfo(req)));
  }

  @Patch("enrollments/:id")
  @RequirePermission("enrollments.manage")
  async setStatus(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @Body(zodPipe(enrollmentStatusSchema)) body: EnrollmentStatusInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.learning.setEnrollmentStatus(params.id, body, actor, requestInfo(req)));
  }

  @Get("reviews")
  @RequirePermission("reviews.moderate")
  async reviews(@Query(zodPipe(reviewQuerySchema)) query: ReviewQuery) {
    const { items, meta } = await this.learning.listReviews(query);
    return ok(items, meta);
  }

  @Patch("reviews/:id")
  @RequirePermission("reviews.moderate")
  async moderate(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @Body(zodPipe(reviewModerateSchema)) body: ReviewModerateInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(
      await this.learning.moderateReview(params.id, body.status, body.reason, actor, requestInfo(req)),
    );
  }
}
