import { Body, Controller, HttpCode, Delete, Get, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { staffInvitationSchema, type StaffInvitationInput } from "@raderah/shared";
import {
  AuthRequest,
  CurrentUser,
  RequirePermission,
  requestInfo,
  type PrincipalUser,
  type RequestWithAuth,
} from "./principal.js";
import { StaffInvitationService } from "./invitations.service.js";
import { ok, zodPipe } from "../common/index.js";

const idParamsSchema = z.object({ id: z.string().min(1).max(26) });

/** Staff provisioning (invitation-only; role scope enforced by canAssignRole). */
@Controller("staff/invitations")
@RequirePermission("staff.manage")
export class StaffInvitationsController {
  constructor(private readonly invitations: StaffInvitationService) {}

  @Get()
  async list() {
    return ok(await this.invitations.listPending());
  }

  @HttpCode(200)
  @Post()
  async create(
    @Body(zodPipe(staffInvitationSchema)) body: StaffInvitationInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.invitations.create(actor, body, requestInfo(req)));
  }

  @Delete(":id")
  async revoke(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.invitations.revoke(params.id, actor, requestInfo(req)));
  }
}
