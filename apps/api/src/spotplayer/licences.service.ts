import { Inject, Injectable, Logger } from "@nestjs/common";
import type { PageMeta, SpotLicenceDto, SpotLicenceQuery, SpotLicenceStatus } from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { FieldCipher } from "../crypto/index.js";
import { pageMeta, skipTake } from "../common/index.js";
import { PrismaService } from "../prisma/index.js";
import type { Prisma, SpotLicence } from "../generated/prisma/client.js";
import type { PrincipalUser, RequestInfo } from "../auth/principal.js";
import type { SpotOperationResult } from "./spotplayer.providers.js";
import { SpotPlayerService } from "./spotplayer.service.js";

const failure = (r: SpotOperationResult): string => (r.status === "FAILED" ? r.error : "unexpected response");
/** a failed issuance is retried lazily, but not more often than this */
const RETRY_BACKOFF_MS = 2 * 60_000;
const PAYLOAD_MAX = 100;

/**
 * SpotPlayer licences: one per enrolment in a course that is linked to SpotPlayer courses.
 * Issuance is asynchronous to enrolment on purpose: a SpotPlayer outage never blocks an enrolment —
 * the row stays PENDING/FAILED and is retried when the learner opens the course (or by an admin).
 */
@Injectable()
export class LicencesService {
  private readonly logger = new Logger(LicencesService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FieldCipher) private readonly cipher: FieldCipher,
    private readonly spot: SpotPlayerService,
    private readonly audit: AuditService,
  ) {}

  /** Courses with linked SpotPlayer courses need a licence per enrolment. */
  async needsLicence(courseId: string): Promise<boolean> {
    const course = await this.prisma.course.findUnique({ where: { id: courseId }, select: { spotCourseIds: true } });
    return !!course && course.spotCourseIds.length > 0;
  }

  /**
   * Makes sure an active enrolment owns a working licence; retries pending/failed rows with a
   * back-off. Returns the (possibly still pending) row, or null when the course needs no licence.
   */
  async ensureForEnrollment(
    enrollment: { id: string; userId: string; courseId: string },
    actor: PrincipalUser | { userId: string; fullName: string },
    req: RequestInfo,
  ): Promise<SpotLicence | null> {
    if (!(await this.needsLicence(enrollment.courseId))) return null;
    const key = { userId: enrollment.userId, courseId: enrollment.courseId, enrollmentId: enrollment.id };
    let row = await this.prisma.spotLicence.findUnique({ where: { userId_courseId_enrollmentId: key } });
    if (!row) {
      row = await this.prisma.spotLicence
        .create({
          data: {
            userId: enrollment.userId,
            courseId: enrollment.courseId,
            enrollmentId: enrollment.id,
            payload: `raderah:${enrollment.courseId}:${enrollment.userId}`.slice(0, PAYLOAD_MAX),
          },
        })
        .catch(async (e: unknown) => {
          // concurrent double click → the existing row is the answer
          if (typeof e === "object" && e && "code" in e && (e as { code?: string }).code === "P2002") {
            return this.prisma.spotLicence.findUniqueOrThrow({ where: { userId_courseId_enrollmentId: key } });
          }
          throw e;
        });
    }
    if (row.status === "PENDING" || (row.status === "FAILED" && Date.now() - row.updatedAt.getTime() >= RETRY_BACKOFF_MS)) {
      return this.issue(row.id, actor, req);
    }
    // the learner re-enrolled after cancelling: the licence that went with the enrolment comes back
    // (a licence revoked by staff is only restored by staff)
    if (row.status === "REVOKED" && row.revokeReason === "enrolment")
      return this.restore(row.id, actor, req);
    return row;
  }

  /** Calls SpotPlayer for a pending/failed row and records the outcome (never throws on provider failure). */
  async issue(
    id: string,
    actor: PrincipalUser | { userId: string; fullName: string },
    req: RequestInfo,
  ): Promise<SpotLicence> {
    const row = await this.prisma.spotLicence.findUnique({
      where: { id },
      include: { user: { select: { fullName: true, phone: true, email: true } }, course: { select: { spotCourseIds: true } } },
    });
    if (!row) throw new Error("licence row disappeared");
    if (row.status === "ACTIVE" || row.status === "REVOKED") return row;
    // exactly one issuer per row: the optimistic claim (attempts as a version counter) makes a
    // concurrent second call — the learner's page and an admin retry at the same time — back off.
    // Without it the slower caller re-issued a SECOND vendor licence that stayed active forever.
    const claimed = await this.prisma.spotLicence.updateMany({
      where: { id, status: { in: ["PENDING", "FAILED"] }, attempts: row.attempts },
      data: { attempts: row.attempts + 1 },
    });
    if (!claimed.count) {
      this.logger.warn(`licence ${id}: issuance already claimed by another caller — standing back`);
      return this.prisma.spotLicence.findUniqueOrThrow({ where: { id } });
    }
    const phone = this.phoneOf(row.user);
    const email = this.emailOf(row.user);
    const result = await this.spot.createLicence({
      courseIds: row.course.spotCourseIds,
      name: row.user.fullName,
      // SpotPlayer requires a watermark; the learner's phone (or e-mail for staff) identifies the
      // copy — the sealed e-mail column must be decrypted first: the ciphertext is neither a
      // readable watermark nor something to hand a third party
      watermark: phone ?? email ?? "raderah",
      payload: row.payload,
    });
    const attempts = { attempts: row.attempts + 1 };
    const error = failure(result);
    if (result.status === "CREATED" && result.remote) {
      const saved = await this.prisma.spotLicence.update({
        where: { id },
        data: {
          ...attempts,
          status: "ACTIVE",
          remoteId: result.remote.id,
          keyEnc: this.cipher.encrypt(result.remote.key),
          url: result.remote.url || null,
          lastError: null,
          issuedAt: new Date(),
        },
      });
      this.audit.log({
        action: AuditAction.SPOT_LICENCE_ISSUED,
        actorId: actor.userId,
        actorName: actor.fullName,
        entityType: "spot_licence",
        entityId: id,
        metadata: { userId: row.userId, courseId: row.courseId, provider: result.provider, attempts: attempts.attempts },
        req,
      });
      return saved;
    }
    const saved = await this.prisma.spotLicence.update({
      where: { id },
      data: { ...attempts, status: "FAILED", lastError: error.slice(0, 200) },
    });
    this.logger.warn(`spotplayer licence ${id} not issued (attempt ${attempts.attempts}): ${error}`);
    this.audit.log({
      action: AuditAction.SPOT_LICENCE_FAILED,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "spot_licence",
      entityId: id,
      metadata: { userId: row.userId, courseId: row.courseId, provider: result.provider, error, attempts: attempts.attempts },
      req,
    });
    return saved;
  }

  /**
   * Blocks the licence at SpotPlayer (every device counter set to 0) and marks it REVOKED.
   * When SpotPlayer did not accept the edit the row stays ACTIVE with `lastError` — we never claim
   * a revocation that did not happen.
   */
  async revoke(
    id: string,
    actor: PrincipalUser | { userId: string; fullName: string },
    req: RequestInfo,
    reason: string,
    category: "enrolment" | "staff" | "suspension" = "staff",
  ): Promise<SpotLicence> {
    const row = await this.prisma.spotLicence.findUnique({ where: { id } });
    if (!row) throw new Error("licence row disappeared");
    if (row.status !== "ACTIVE" || !row.remoteId) {
      return row.status === "PENDING" || row.status === "FAILED"
        ? this.prisma.spotLicence.update({
            where: { id },
            data: { status: "REVOKED", revokedAt: new Date(), revokeReason: category },
          })
        : row;
    }
    const result = await this.spot.blockLicence(row.remoteId);
    if (result.status !== "UPDATED") {
      this.logger.warn(`spotplayer licence ${id} not blocked: ${failure(result)}`);
      return this.prisma.spotLicence.update({ where: { id }, data: { lastError: `block: ${failure(result)}`.slice(0, 200) } });
    }
    const saved = await this.prisma.spotLicence.update({
      where: { id },
      data: { status: "REVOKED", revokedAt: new Date(), lastError: null, revokeReason: category },
    });
    this.audit.log({
      action: AuditAction.SPOT_LICENCE_REVOKED,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "spot_licence",
      entityId: id,
      metadata: { userId: row.userId, courseId: row.courseId, reason },
      req,
    });
    return saved;
  }

  /** Revokes every working licence of a user (suspension) — best effort, failures are logged. */
  async revokeAllForUser(userId: string, actor: PrincipalUser, req: RequestInfo, reason: string): Promise<number> {
    const rows = await this.prisma.spotLicence.findMany({ where: { userId, status: "ACTIVE" }, select: { id: true } });
    let revoked = 0;
    for (const row of rows) {
      const saved = await this.revoke(row.id, actor, req, reason, "suspension").catch((e: unknown) => {
        this.logger.error(`spotplayer licence revoke failed for row ${row.id}: ${(e as Error).message}`);
        return null;
      });
      if (saved?.status === "REVOKED") revoked += 1;
    }
    return revoked;
  }

  /**
   * Restores exactly the licences a suspension revoked (revokeReason "suspension") — what the
   * un-suspension gives back. Staff-revoked licences ("staff") are a decision and stay revoked.
   */
  async restoreAllForUser(userId: string, actor: PrincipalUser, req: RequestInfo): Promise<number> {
    const rows = await this.prisma.spotLicence.findMany({
      where: { userId, status: "REVOKED", revokeReason: "suspension" },
      select: { id: true },
    });
    let restored = 0;
    for (const row of rows) {
      const saved = await this.restore(row.id, actor, req).catch((e: unknown) => {
        this.logger.error(`spotplayer licence restore failed for row ${row.id}: ${(e as Error).message}`);
        return null;
      });
      if (saved?.status === "ACTIVE") restored += 1;
    }
    return restored;
  }

  /** Restores a revoked licence (web-player devices allowed again) and marks it ACTIVE. */
  async restore(
    id: string,
    actor: PrincipalUser | { userId: string; fullName: string },
    req: RequestInfo,
  ): Promise<SpotLicence> {
    const row = await this.prisma.spotLicence.findUnique({ where: { id } });
    if (!row) throw new Error("licence row disappeared");
    if (row.status !== "REVOKED" || !row.remoteId) return row;
    const result = await this.spot.restoreLicence(row.remoteId);
    if (result.status !== "UPDATED") {
      this.logger.warn(`spotplayer licence ${id} not restored: ${failure(result)}`);
      return this.prisma.spotLicence.update({ where: { id }, data: { lastError: `restore: ${failure(result)}`.slice(0, 200) } });
    }
    const saved = await this.prisma.spotLicence.update({
      where: { id },
      data: { status: "ACTIVE", revokedAt: null, lastError: null },
    });
    this.audit.log({
      action: AuditAction.SPOT_LICENCE_RESTORED,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "spot_licence",
      entityId: id,
      metadata: { userId: row.userId, courseId: row.courseId },
      req,
    });
    return saved;
  }

  /** Revokes the licence of one enrolment (cancel / set to CANCELLED); null when there is none. */
  async revokeForEnrollment(
    enrollment: { userId: string; courseId: string; id: string },
    actor: PrincipalUser | { userId: string; fullName: string },
    req: RequestInfo,
    reason: string,
  ): Promise<SpotLicence | null> {
    const row = await this.prisma.spotLicence.findUnique({
      where: { userId_courseId_enrollmentId: { userId: enrollment.userId, courseId: enrollment.courseId, enrollmentId: enrollment.id } },
      select: { id: true },
    });
    return row ? this.revoke(row.id, actor, req, reason, "enrolment") : null;
  }

  /** Restores the licence of one enrolment (re-activation); null when there is none. */
  async restoreForEnrollment(
    enrollment: { userId: string; courseId: string; id: string },
    actor: PrincipalUser | { userId: string; fullName: string },
    req: RequestInfo,
  ): Promise<SpotLicence | null> {
    const row = await this.prisma.spotLicence.findUnique({
      where: { userId_courseId_enrollmentId: { userId: enrollment.userId, courseId: enrollment.courseId, enrollmentId: enrollment.id } },
      select: { id: true },
    });
    return row ? this.restore(row.id, actor, req) : null;
  }

  async retry(id: string, actor: PrincipalUser, req: RequestInfo): Promise<SpotLicence> {
    const row = await this.prisma.spotLicence.findUnique({ where: { id } });
    if (!row) throw new Error("licence row disappeared");
    if (row.status !== "PENDING" && row.status !== "FAILED") return row;
    return this.issue(id, actor, req);
  }

  /** The learner's own licence for an enrolment: the key is returned only while the licence works. */
  async forKey(
    userId: string,
    courseId: string,
    enrollmentId: string,
  ): Promise<{ status: SpotLicenceStatus; key: string | null; courseIds: string[] } | null> {
    const row = await this.prisma.spotLicence.findUnique({
      where: { userId_courseId_enrollmentId: { userId, courseId, enrollmentId } },
      include: { course: { select: { spotCourseIds: true } } },
    });
    if (!row) return null;
    return {
      status: row.status,
      key: row.status === "ACTIVE" && row.remoteId && row.keyEnc ? this.cipher.decrypt(row.keyEnc) : null,
      courseIds: row.course.spotCourseIds,
    };
  }

  async list(query: SpotLicenceQuery): Promise<{ items: SpotLicenceDto[]; meta: PageMeta }> {
    const where: Prisma.SpotLicenceWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.userId) where.userId = query.userId;
    if (query.courseId) where.courseId = query.courseId;
    if (query.q) where.payload = { contains: query.q.trim() };
    const { skip, take } = skipTake(query.page, query.pageSize);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.spotLicence.count({ where }),
      this.prisma.spotLicence.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        include: { user: { select: { id: true, fullName: true } }, course: { select: { id: true, title: true } } },
      }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        userId: r.user.id,
        userName: r.user.fullName,
        courseId: r.course.id,
        courseTitle: r.course.title,
        status: r.status,
        /** remote licence id is shown to licence managers for support; the key never is */
        remoteId: r.remoteId,
        attempts: r.attempts,
        lastError: r.status === "FAILED" ? r.lastError : null,
        issuedAt: r.issuedAt?.toISOString() ?? null,
        revokedAt: r.revokedAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      })),
      meta: pageMeta(total, query.page, query.pageSize),
    };
  }

  private phoneOf(user: { phone: string | null }): string | null {
    if (!user.phone) return null;
    try {
      return this.cipher.decrypt(user.phone);
    } catch {
      return null;
    }
  }

  /** the sealed e-mail column, decrypted for the licence watermark (B10) */
  private emailOf(user: { email: string | null }): string | null {
    if (!user.email) return null;
    try {
      return this.cipher.decrypt(user.email);
    } catch {
      return null;
    }
  }
}
