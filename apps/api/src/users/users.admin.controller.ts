import { Body, Controller, HttpCode, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import {
  adminUserQuerySchema,
  adminUserUpdateSchema,
  type AdminUserQuery,
  type AdminUserUpdateInput,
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
import { UsersService } from "./users.service.js";
import { LicencesService } from "../spotplayer/index.js";

const idParamsSchema = z.object({ id: z.string().min(1).max(26) });

/**
 * User administration. Every decision (who may be touched, which role may be assigned) is made in
 * UsersService from the database rows — the UI only ever sends the intent.
 */
@Controller("users")
@RequirePermission("users.read")
export class UsersAdminController {
  constructor(
    private readonly users: UsersService,
    private readonly licences: LicencesService,
  ) {}

  @Get()
  async list(@Query(zodPipe(adminUserQuerySchema)) query: AdminUserQuery) {
    const { items, meta } = await this.users.list({ ...query, q: query.q || undefined });
    return ok(items, meta);
  }

  @Get(":id")
  async detail(@Param(zodPipe(idParamsSchema)) params: { id: string }) {
    return ok(await this.users.detail(params.id));
  }

  @Patch(":id")
  @RequirePermission("users.manage")
  async update(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @Body(zodPipe(adminUserUpdateSchema)) body: AdminUserUpdateInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    const info = requestInfo(req);
    let user = await this.users.getById(params.id);
    if (body.role && body.role !== user.role)
      user = await this.users.changeRole(actor, params.id, body.role, info);
    if (body.status && body.status !== user.status) {
      const wasSuspended = user.status === "SUSPENDED";
      user = await this.users.changeStatus(actor, params.id, body.status, info);
      // a suspended account must not keep playing: block its SpotPlayer licences too
      if (body.status === "SUSPENDED") {
        await this.licences.revokeAllForUser(params.id, actor, info, "account suspended");
      } else if (wasSuspended && body.status === "ACTIVE") {
        // un-suspending gives back what the suspension took — a paying learner's licences must
        // not stay dead until someone restores each one by hand (each restore is audited per licence)
        await this.licences.restoreAllForUser(params.id, actor, info);
      }
    }
    return ok(this.users.toListItem(user));
  }

  /** Erases the person's personal data (irreversible) — the data-removal path (docs/security.md). */
  @HttpCode(200)
  @Post(":id/anonymize")
  @RequirePermission("users.manage")
  async anonymize(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    const info = requestInfo(req);
    // a learner whose enrolments still work keeps the licences they paid for (blocked, not revoked):
    // removing the personal data must not retroactively delete what was purchased
    await this.licences.revokeAllForUser(params.id, actor, info, "account anonymized");
    const user = await this.users.anonymize(actor, params.id, info);
    return ok(this.users.toListItem(user));
  }

  @HttpCode(200)
  @Post(":id/mfa-reset")
  @RequirePermission("staff.manage")
  async resetMfa(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(this.users.toListItem(await this.users.resetMfa(actor, params.id, requestInfo(req))));
  }
}
