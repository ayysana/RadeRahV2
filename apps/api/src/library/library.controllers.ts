import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import {
  articleQuerySchema,
  articleUpdateSchema,
  articleUpsertSchema,
  fileCreateExternalSchema,
  fileQuerySchema,
  fileUpdateSchema,
  fileUploadQuerySchema,
  type ArticleQuery,
  type ArticleUpdateInput,
  type ArticleUpsertInput,
  type FileCreateExternalInput,
  type FileQuery,
  type FileUpdateInput,
  type FileUploadQuery,
} from "@raderah/shared";
import {
  AuthRequest,
  CurrentUser,
  OptionalUser,
  Public,
  RequirePermission,
  requestInfo,
  type PrincipalUser,
  type RequestWithAuth,
} from "../auth/principal.js";
import { notFound, ok, zodPipe } from "../common/index.js";
import { LibraryService } from "./library.service.js";

const idParamsSchema = z.object({ id: z.string().trim().min(1).max(80) });

@Controller("files")
export class FilesController {
  constructor(private readonly library: LibraryService) {}

  @Public()
  @Get()
  async list(@Query(zodPipe(fileQuerySchema)) query: FileQuery) {
    const { items, meta } = await this.library.listFiles(query);
    return ok(items, meta);
  }

  /** PUBLIC files are downloadable by anyone; RESTRICTED files need the signed-in student's enrolment. */
  @Public()
  @Get(":id/download")
  async download(@Param(zodPipe(idParamsSchema)) params: { id: string }, @OptionalUser() user: PrincipalUser | null, @Res() res: Response) {
    const target = await this.library.download(params.id, user);
    if (target.kind === "redirect") return res.redirect(302, target.url);
    res.setHeader("Content-Type", target.contentType);
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(target.fileName)}`);
    res.setHeader("Cache-Control", "private, max-age=0, no-store");
    return res.send(Buffer.from(target.body));
  }

  /** staff only: the file with its external link (needed to edit a linked file) */
  @Get(":id/detail")
  @RequirePermission("content.read")
  async detail(@Param(zodPipe(idParamsSchema)) params: { id: string }) {
    return ok(await this.library.fileDetail(params.id));
  }

  /** raw binary body (mounted in app.setup.ts); metadata travels in the query string */
  @HttpCode(200)
  @Post("upload")
  @RequirePermission("content.manage")
  async upload(@Query(zodPipe(fileUploadQuerySchema)) query: FileUploadQuery, @CurrentUser() actor: PrincipalUser, @AuthRequest() req: RequestWithAuth) {
    return ok(await this.library.upload(query, req.body as Buffer, actor, requestInfo(req)));
  }

  @HttpCode(200)
  @Post()
  @RequirePermission("content.manage")
  async createExternal(
    @Body(zodPipe(fileCreateExternalSchema)) body: FileCreateExternalInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.library.createExternal(body, actor, requestInfo(req)));
  }

  @Patch(":id")
  @RequirePermission("content.manage")
  async update(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @Body(zodPipe(fileUpdateSchema)) body: FileUpdateInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.library.updateFile(params.id, body, actor, requestInfo(req)));
  }

  @Delete(":id")
  @RequirePermission("content.manage")
  async remove(@Param(zodPipe(idParamsSchema)) params: { id: string }, @CurrentUser() actor: PrincipalUser, @AuthRequest() req: RequestWithAuth) {
    return ok(await this.library.deleteFile(params.id, actor, requestInfo(req)));
  }
}

@Controller("articles")
export class ArticlesController {
  constructor(private readonly library: LibraryService) {}

  @Public()
  @Get()
  async list(@Query(zodPipe(articleQuerySchema)) query: ArticleQuery, @OptionalUser() user: PrincipalUser | null) {
    const staff = !!user && user.role !== "STUDENT";
    const { items, meta } = await this.library.listArticles(query, staff);
    return ok(items, meta);
  }

  @Public()
  @Get(":id")
  async detail(@Param(zodPipe(idParamsSchema)) params: { id: string }, @OptionalUser() user: PrincipalUser | null) {
    const staff = !!user && user.role !== "STUDENT";
    // staff may read drafts; the public read counts a view
    const article = staff ? await this.library.article(params.id, true) : await this.library.viewArticle(params.id);
    if (!article) throw notFound("مقاله");
    return ok(article);
  }

  @HttpCode(200)
  @Post()
  @RequirePermission("content.manage")
  async create(@Body(zodPipe(articleUpsertSchema)) body: ArticleUpsertInput, @CurrentUser() actor: PrincipalUser, @AuthRequest() req: RequestWithAuth) {
    return ok(await this.library.createArticle(body, actor, requestInfo(req)));
  }

  @Patch(":id")
  @RequirePermission("content.manage")
  async update(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @Body(zodPipe(articleUpdateSchema)) body: ArticleUpdateInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.library.updateArticle(params.id, body, actor, requestInfo(req)));
  }

  @Delete(":id")
  @RequirePermission("content.manage")
  async remove(@Param(zodPipe(idParamsSchema)) params: { id: string }, @CurrentUser() actor: PrincipalUser, @AuthRequest() req: RequestWithAuth) {
    return ok(await this.library.deleteArticle(params.id, actor, requestInfo(req)));
  }
}
