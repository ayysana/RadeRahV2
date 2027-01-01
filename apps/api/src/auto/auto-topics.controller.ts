import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from "@nestjs/common";
import { z } from "zod";
import {
  autoTopicUpdateSchema,
  autoTopicUpsertSchema,
  type AutoTopicUpdateInput,
  type AutoTopicUpsertInput,
} from "@raderah/shared";
import {
  AuthRequest,
  CurrentUser,
  Public,
  RequirePermission,
  requestInfo,
  type PrincipalUser,
  type RequestWithAuth,
} from "../auth/principal.js";
import { ok, zodPipe } from "../common/index.js";
import { AutoTopicsService } from "./auto-topics.service.js";

const idParamsSchema = z.object({ id: z.string().trim().min(1).max(40) });

/** Public: the active topics of «دوره‌های تخصصی خودرو» (the home page and /auto). */
@Public()
@Controller("auto-topics")
export class PublicAutoTopicsController {
  constructor(private readonly topics: AutoTopicsService) {}

  @Get()
  async list() {
    return ok(await this.topics.listActive());
  }
}

/** Staff management of the topics (admin panel → دوره‌ها). Reads need content.read, writes content.manage. */
@Controller("content/auto-topics")
export class AutoTopicsController {
  constructor(private readonly topics: AutoTopicsService) {}

  @Get()
  @RequirePermission("content.read")
  async list() {
    return ok(await this.topics.listAll());
  }

  @HttpCode(200)
  @Post()
  @RequirePermission("content.manage")
  async create(
    @Body(zodPipe(autoTopicUpsertSchema)) body: AutoTopicUpsertInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.topics.create(body, actor, requestInfo(req)));
  }

  @Patch(":id")
  @RequirePermission("content.manage")
  async update(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @Body(zodPipe(autoTopicUpdateSchema)) body: AutoTopicUpdateInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.topics.update(params.id, body, actor, requestInfo(req)));
  }

  @Delete(":id")
  @RequirePermission("content.manage")
  async remove(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.topics.delete(params.id, actor, requestInfo(req)));
  }
}
