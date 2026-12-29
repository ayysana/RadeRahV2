import { Controller, Get, Query } from "@nestjs/common";
import { auditQuerySchema, type AuditQuery } from "@raderah/shared";
import { ok, pageMeta, skipTake, zodPipe } from "../common/index.js";
import { RequirePermission } from "../auth/principal.js";
import { PrismaService } from "../prisma/index.js";
import type { Prisma } from "../generated/prisma/client.js";

/** Append-only audit trail (read-only, paged, filterable by action / actor / entity type). */
@RequirePermission("audit.read")
@Controller("audit-logs")
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@Query(zodPipe(auditQuerySchema)) query: AuditQuery) {
    const where: Prisma.AuditLogWhereInput = {};
    if (query.action) where.action = query.action;
    if (query.actorId) where.actorId = query.actorId;
    if (query.entityType) where.entityType = query.entityType;
    if (query.q) where.actorName = { contains: query.q, mode: "insensitive" };
    const { skip, take } = skipTake(query.page, query.pageSize);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({ where, skip, take, orderBy: [{ createdAt: "desc" }, { id: "asc" }] }),
    ]);
    return ok(
      rows.map((r) => ({
        id: r.id,
        actorId: r.actorId,
        actorName: r.actorName,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        metadata: (r.metadata as Record<string, unknown> | null) ?? null,
        ip: r.ip,
        requestId: r.requestId,
        createdAt: r.createdAt.toISOString(),
      })),
      pageMeta(total, query.page, query.pageSize),
    );
  }
}
