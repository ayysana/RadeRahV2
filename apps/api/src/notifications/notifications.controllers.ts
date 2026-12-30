import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import {
  adminNotificationQuerySchema,
  broadcastSchema,
  contactCreateSchema,
  contactQuerySchema,
  contactStatusSchema,
  mailLogQuerySchema,
  notificationListQuerySchema,
  type AdminNotificationQuery,
  type BroadcastInput,
  type ContactCreateInput,
  type ContactQuery,
  type ContactStatusInput,
  type MailLogQuery,
  type NotificationListQuery,
} from "@raderah/shared";
import { AuthRequest, CurrentUser, Public, RequirePermission, requestInfo, type PrincipalUser, type RequestWithAuth } from "../auth/principal.js";
import { ok, pageMeta, zodPipe } from "../common/index.js";
import { ContactService } from "./contact.service.js";
import { NotificationsService } from "./notifications.service.js";

const idParams = z.object({ id: z.string().trim().min(1).max(26) });

@Controller()
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly contact: ContactService,
  ) {}

  /** public: the "ارتباط با ما" form (rate limited per IP) */
  @Public()
  @HttpCode(200)
  @Post("contact")
  async submit(@Body(zodPipe(contactCreateSchema)) body: ContactCreateInput, @AuthRequest() req: RequestWithAuth) {
    return ok(await this.contact.submit(body, requestInfo(req)));
  }

  @Get("me/notifications")
  async list(@Query(zodPipe(notificationListQuerySchema)) query: NotificationListQuery, @CurrentUser() actor: PrincipalUser) {
    const { items, total } = await this.notifications.listFor(actor.userId, query.page, query.pageSize, query.unreadOnly);
    return ok(items, pageMeta(total, query.page, query.pageSize));
  }

  /** cheap polling endpoint for the header badge */
  @Get("me/notifications/unread-count")
  async unread(@CurrentUser() actor: PrincipalUser) {
    return ok({ unread: await this.notifications.unreadCount(actor.userId) });
  }

  @HttpCode(200)
  @Post("me/notifications/:id/read")
  async read(@Param(zodPipe(idParams)) params: { id: string }, @CurrentUser() actor: PrincipalUser) {
    return ok(await this.notifications.markRead(actor.userId, params.id));
  }

  @HttpCode(200)
  @Post("me/notifications/read-all")
  async readAll(@CurrentUser() actor: PrincipalUser) {
    return ok(await this.notifications.markAllRead(actor.userId));
  }
}

@Controller("admin")
export class NotificationsAdminController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly contact: ContactService,
  ) {}

  @Get("notifications")
  @RequirePermission("notifications.manage")
  async list(@Query(zodPipe(adminNotificationQuerySchema)) query: AdminNotificationQuery) {
    const { items, total } = await this.notifications.adminList(query);
    return ok(items, pageMeta(total, query.page, query.pageSize));
  }

  @HttpCode(200)
  @Post("notifications")
  @RequirePermission("notifications.manage")
  async broadcast(@Body(zodPipe(broadcastSchema)) body: BroadcastInput, @CurrentUser() actor: PrincipalUser, @AuthRequest() req: RequestWithAuth) {
    return ok(await this.notifications.broadcast(body, actor, requestInfo(req)));
  }

  /** every e-mail attempt and its provider-confirmed status */
  @Get("mail")
  @RequirePermission("notifications.manage")
  async mail(@Query(zodPipe(mailLogQuerySchema)) query: MailLogQuery) {
    const { items, total } = await this.notifications.mailLog(query.page, query.pageSize, query.status);
    return ok(items, pageMeta(total, query.page, query.pageSize));
  }

  @Get("messages")
  @RequirePermission("messages.manage")
  async messages(@Query(zodPipe(contactQuerySchema)) query: ContactQuery) {
    const { items, total } = await this.contact.list(query);
    return ok(items, pageMeta(total, query.page, query.pageSize));
  }

  @Patch("messages/:id")
  @RequirePermission("messages.manage")
  async messageStatus(
    @Param(zodPipe(idParams)) params: { id: string },
    @Body(zodPipe(contactStatusSchema)) body: ContactStatusInput,
    @CurrentUser() actor: PrincipalUser,
    @AuthRequest() req: RequestWithAuth,
  ) {
    return ok(await this.contact.setStatus(params.id, body, actor, requestInfo(req)));
  }
}
