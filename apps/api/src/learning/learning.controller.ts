import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import { z } from "zod";
import {
  progressUpdateSchema,
  reviewUpsertSchema,
  type ProgressUpdateInput,
  type ReviewUpsertInput,
} from "@raderah/shared";
import {
  AuthRequest,
  CurrentUser,
  Kinds,
  requestInfo,
  type PrincipalUser,
  type RequestWithAuth,
} from "../auth/principal.js";
import { ok, zodPipe } from "../common/index.js";
import { LearningService } from "./learning.service.js";

const courseParamsSchema = z.object({ id: z.string().trim().min(1).max(60) });
const itemParamsSchema = z.object({ itemId: z.string().trim().min(1).max(26) });

/** Student learning area: enrolment, progress, reviews and the dashboard overview. */
@Controller()
export class LearningController {
  constructor(private readonly learning: LearningService) {}

  @Kinds("STUDENT")
  @HttpCode(200)
  @Post("courses/:id/enroll")
  async enroll(
    @Param(zodPipe(courseParamsSchema)) params: { id: string },
    @CurrentUser() user: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.learning.enroll(user.userId, params.id, requestInfo(req)));
  }

  /** Roomit classroom link of an enrolled course (null url = «به‌زودی»); never part of any public response */
  @Kinds("STUDENT")
  @Get("courses/:id/classroom")
  async classroom(@Param(zodPipe(courseParamsSchema)) params: { id: string }, @CurrentUser() user: PrincipalUser) {
    return ok(await this.learning.classroom(user.userId, params.id));
  }

  @Kinds("STUDENT")
  @Delete("me/enrollments/:id")
  async cancel(
    @Param(zodPipe(courseParamsSchema)) params: { id: string },
    @CurrentUser() user: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.learning.cancel(user.userId, params.id, user, requestInfo(req)));
  }

  @Get("me/enrollments")
  async mine(@CurrentUser() user: PrincipalUser) {
    return ok(await this.learning.mine(user.userId));
  }

  /** Phase 3: the learner's lesson list + SpotPlayer licence for one enrolled course */
  @Get("me/courses/:id/lessons")
  async lessons(
    @Param(zodPipe(courseParamsSchema)) params: { id: string },
    @CurrentUser() user: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.learning.lessons(user.userId, params.id, user, requestInfo(req)));
  }

  @Get("me/overview")
  async overview(@CurrentUser() user: PrincipalUser) {
    return ok(await this.learning.overview(user.userId));
  }

  @Put("me/items/:itemId/progress")
  async progress(
    @Param(zodPipe(itemParamsSchema)) params: { itemId: string },
    @Body(zodPipe(progressUpdateSchema)) body: ProgressUpdateInput,
    @CurrentUser() user: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(
      await this.learning.recordProgress(
        user.userId,
        params.itemId,
        body.positionSec,
        user,
        requestInfo(req),
      ),
    );
  }

  @Kinds("STUDENT")
  @HttpCode(200)
  @Post("courses/:id/reviews")
  async upsertReview(
    @Param(zodPipe(courseParamsSchema)) params: { id: string },
    @Body(zodPipe(reviewUpsertSchema)) body: ReviewUpsertInput,
    @CurrentUser() user: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.learning.upsertReview(user.userId, params.id, body, user, requestInfo(req)));
  }

  @Get("me/reviews")
  async myReviews(@CurrentUser() user: PrincipalUser) {
    return ok(await this.learning.myReviews(user.userId));
  }

  @Delete("me/reviews/:id")
  async deleteReview(
    @Param(zodPipe(courseParamsSchema)) params: { id: string },
    @CurrentUser() user: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.learning.deleteReview(user.userId, params.id, user, requestInfo(req)));
  }
}
