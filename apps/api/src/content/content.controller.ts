import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { z } from "zod";
import {
  categoryUpdateSchema,
  categoryUpsertSchema,
  courseAdminQuerySchema,
  courseItemsReplaceSchema,
  courseUpdateSchema,
  courseUpsertSchema,
  majorUpdateSchema,
  majorUpsertSchema,
  type CategoryUpdateInput,
  type CategoryUpsertInput,
  type CourseAdminQuery,
  type CourseItemsReplaceInput,
  type CourseUpdateInput,
  type CourseUpsertInput,
  type MajorUpdateInput,
  type MajorUpsertInput,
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
import { ContentService } from "./content.service.js";

const idParamsSchema = z.object({ id: z.string().trim().min(1).max(80) });

/**
 * Content management for staff (content.manage). Every write is validated with the shared zod
 * schemas, audited, and refuses to delete anything that has dependent data.
 */
@Controller("content")
@RequirePermission("content.manage")
export class ContentController {
  constructor(private readonly content: ContentService) {}

  // ---------- majors ----------
  @Get("majors")
  async majors() {
    return ok(await this.content.listMajors());
  }

  @HttpCode(200)
  @Post("majors")
  async createMajor(
    @Body(zodPipe(majorUpsertSchema)) body: MajorUpsertInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.content.createMajor(body, actor, requestInfo(req)));
  }

  @Patch("majors/:id")
  async updateMajor(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @Body(zodPipe(majorUpdateSchema)) body: MajorUpdateInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.content.updateMajor(params.id, body, actor, requestInfo(req)));
  }

  @Delete("majors/:id")
  async deleteMajor(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.content.deleteMajor(params.id, actor, requestInfo(req)));
  }

  // ---------- categories ----------
  @HttpCode(200)
  @Post("categories")
  async createCategory(
    @Body(zodPipe(categoryUpsertSchema)) body: CategoryUpsertInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.content.createCategory(body, actor, requestInfo(req)));
  }

  @Patch("categories/:id")
  async updateCategory(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @Body(zodPipe(categoryUpdateSchema)) body: CategoryUpdateInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.content.updateCategory(params.id, body, actor, requestInfo(req)));
  }

  @Delete("categories/:id")
  async deleteCategory(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.content.deleteCategory(params.id, actor, requestInfo(req)));
  }

  // ---------- courses ----------
  @Get("courses")
  async courses(@Query(zodPipe(courseAdminQuerySchema)) query: CourseAdminQuery) {
    const { items, meta } = await this.content.listCourses(query);
    return ok(items, meta);
  }

  @Get("courses/:id")
  async course(@Param(zodPipe(idParamsSchema)) params: { id: string }) {
    return ok(await this.content.adminCourse(params.id));
  }

  @HttpCode(200)
  @Post("courses")
  async createCourse(
    @Body(zodPipe(courseUpsertSchema)) body: CourseUpsertInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.content.createCourse(body, actor, requestInfo(req)));
  }

  @Patch("courses/:id")
  async updateCourse(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @Body(zodPipe(courseUpdateSchema)) body: CourseUpdateInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.content.updateCourse(params.id, body, actor, requestInfo(req)));
  }

  @Delete("courses/:id")
  async deleteCourse(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.content.deleteCourse(params.id, actor, requestInfo(req)));
  }

  // ---------- items ----------
  @Get("courses/:id/items")
  async items(@Param(zodPipe(idParamsSchema)) params: { id: string }) {
    return ok(await this.content.listItems(params.id));
  }

  @Put("courses/:id/items")
  async replaceItems(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @Body(zodPipe(courseItemsReplaceSchema)) body: CourseItemsReplaceInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.content.replaceItems(params.id, body.items, actor, requestInfo(req)));
  }

  @Delete("items/:id")
  async deleteItem(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.content.deleteItem(params.id, actor, requestInfo(req)));
  }
}
