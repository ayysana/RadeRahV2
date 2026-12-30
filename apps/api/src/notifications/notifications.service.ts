import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { APP_NAME } from "@raderah/shared";
import type {
  AdminNotificationDto,
  BroadcastInput,
  MailLogDto,
  NotificationDto,
  NotificationKind,
} from "@raderah/shared";
import { AuditAction, AuditService } from "../audit/index.js";
import { AppConfigService } from "../config/index.js";
import { FieldCipher } from "../crypto/index.js";
import { MailService, escapeHtml } from "../mail/index.js";
import { PrismaService } from "../prisma/index.js";
import type { MailLog, Notification, Prisma } from "../generated/prisma/client.js";
import type { PrincipalUser, RequestInfo } from "../auth/principal.js";

export const MAIL_MAX_ATTEMPTS = 3;
export const MAIL_RETRY_INTERVAL_MS = 5 * 60_000;
const MAIL_RETRY_MIN_AGE_MS = 2 * 60_000;
/** a claim older than this is considered abandoned (sender died mid-attempt) and may be retaken */
const MAIL_CLAIM_STALE_MS = 5 * 60_000;
const MAIL_BATCH = 50;
const BROADCAST_CHUNK = 200;

export interface NotificationInput {
  kind: NotificationKind;
  title: string;
  body: string;
  /** in-app route such as "/dashboard" */
  link?: string | null;
}

/** `150000` → `۱۵۰٬۰۰۰` (locale grouping; digits stay whatever the locale prints) */
export const toman = (n: number): string => new Intl.NumberFormat("fa-IR").format(n);

/**
 * For hooks inside money flows: the row is stored and the mail is queued in the background; a
 * failing notification is logged and never breaks the payment it belongs to.
 */
export async function notifyQuietly(
  notifications: NotificationsService,
  log: Logger,
  what: string,
  userId: string,
  input: NotificationInput,
  options: { email?: boolean } = { email: true },
): Promise<void> {
  try {
    await notifications.notify(userId, input, { background: true, ...options });
  } catch (e) {
    log.warn(`${what}: notification not stored for user ${userId} — ${(e as Error)?.message ?? e}`);
  }
}

/** plain-text + escaped-HTML e-mail around one notification (links only point into this site) */
export const renderEmail = (p: NotificationInput, cta: { url: string } | null) => ({
  subject: `${p.title} — ${APP_NAME}`,
  text: `${p.title}\n\n${p.body}${cta ? `\n\n${cta.url}` : ""}\n\n${APP_NAME}`,
  html: `<!doctype html><html dir="rtl" lang="fa"><body style="font-family:Tahoma,Arial,sans-serif;direction:rtl;background:#f5f5f5;padding:24px;margin:0">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px">
<h1 style="font-size:18px;margin:0 0 12px;color:#111827">${escapeHtml(p.title)}</h1>
<p style="font-size:14px;line-height:1.9;color:#374151;margin:0;white-space:pre-wrap">${escapeHtml(p.body)}</p>
${cta ? `<p style="margin:20px 0 0"><a href="${escapeHtml(cta.url)}" style="display:inline-block;background:#0d9488;color:#ffffff;text-decoration:none;border-radius:8px;padding:10px 18px;font-size:14px">ورود به ${escapeHtml(APP_NAME)}</a></p>` : ""}
<p style="font-size:12px;color:#9ca3af;margin:24px 0 0">این پیام از سمت ${escapeHtml(APP_NAME)} ارسال شده است.</p>
</div></body></html>`,
});

export const toNotificationDto = (n: Notification): NotificationDto => ({
  id: n.id,
  kind: n.kind,
  title: n.title,
  body: n.body,
  link: n.link ?? null,
  readAt: n.readAt?.toISOString() ?? null,
  createdAt: n.createdAt.toISOString(),
});

/** `someone@example.com` → `s***e@example.com` (the admin list never shows the full address) */
export const maskEmail = (email: string): string => {
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  if (local.length <= 2) return `${local[0]}***@${domain}`;
  return `${local[0]}***${local.at(-1)}@${domain}`;
};

/** e-mail addresses inside free text (SMTP replies echo them) are masked before storage/logging. */
export const maskEmails = (text: string): string =>
  text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => maskEmail(m));

const safeMask = (cipher: FieldCipher, sealed: string): string => {
  try {
    return maskEmail(cipher.decrypt(sealed));
  } catch {
    return "***"; // unreadable sealed address
  }
};

const toMailLogDto = (m: MailLog, cipher: FieldCipher): MailLogDto => ({
  id: m.id,
  notificationId: m.notificationId,
  userId: m.userId,
  to: safeMask(cipher, m.toEnc),
  subject: m.subject,
  status: m.status,
  attempts: m.attempts,
  error: m.error,
  sentAt: m.sentAt?.toISOString() ?? null,
  createdAt: m.createdAt.toISOString(),
});

/**
 * In-app notifications (always) with optional e-mail. Every mail attempt is logged; a mail is
 * `SENT` only when the provider confirmed it, failures are retried up to MAIL_MAX_ATTEMPTS times
 * by a periodic job, and nothing is ever reported as delivered on our say-so.
 */
@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(NotificationsService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly inflight = new Set<Promise<void>>();
  private readonly webUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly cipher: FieldCipher,
    private readonly audit: AuditService,
    config: AppConfigService,
  ) {
    const env = config.env;
    this.webUrl = (
      env.PUBLIC_WEB_URL || (env.NODE_ENV === "production" ? "" : "http://127.0.0.1:3000")
    ).replace(/\/+$/, "");
  }

  onModuleInit(): void {
    this.timer = setInterval(() => void this.retryMail(), MAIL_RETRY_INTERVAL_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    // let a running SMTP exchange finish (bounded: the socket has its own 20 s timeout)
    let guard: NodeJS.Timeout | undefined;
    try {
      await Promise.race([this.idle(), new Promise((r) => (guard = setTimeout(r, 5_000)))]);
    } finally {
      if (guard) clearTimeout(guard);
    }
  }

  private async emailAddress(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (!user?.email) return null;
    try {
      return this.cipher.decrypt(user.email);
    } catch {
      return null; // unreadable sealed value (rotated keys): no mail rather than a wrong address
    }
  }

  /** Stores the notification and — when asked and the user has an address — sends the e-mail. */
  async notify(
    userId: string,
    input: NotificationInput,
    options: { email?: boolean; background?: boolean } = {},
  ): Promise<Notification> {
    const row = await this.prisma.notification.create({
      data: {
        userId,
        kind: input.kind,
        title: input.title.slice(0, 160),
        body: input.body.slice(0, 1000),
        link: input.link ?? null,
      },
    });
    if (options.email) {
      if (options.background) this.track(this.sendFor(row));
      else await this.sendFor(row);
    }
    return row;
  }

  /** Request paths never wait for SMTP: the send runs in the background and is awaited on shutdown. */
  private track(p: Promise<void>): void {
    this.inflight.add(p);
    void p.finally(() => this.inflight.delete(p)).catch(() => undefined);
  }

  /** Resolves when no background send is running (tests, graceful shutdown). */
  async idle(): Promise<void> {
    while (this.inflight.size) await Promise.all([...this.inflight]).catch(() => undefined);
  }

  /**
   * One attempt (or a retry) for one notification's e-mail; never throws into the business flow.
   * A notification has one delivery row: it is created on the first attempt (or beforehand, by a
   * broadcast) and every further attempt is counted on it.
   *
   * Exactly-once: a row already `SENT` is never sent again, and a live attempt is guarded by a
   * `claimedAt` compare-and-set (stale after 5 minutes) so two callers — the broadcast loop and
   * the periodic retryMail, or two API replicas — can never both send the same row. Before the
   * claim existed, a broadcast longer than ~2 minutes of SMTP time overlapped with the retry
   * loop and the tail of the audience received its e-mail twice.
   */
  private async sendFor(notification: Notification): Promise<void> {
    let log = await this.prisma.mailLog.findFirst({
      where: { notificationId: notification.id },
      orderBy: { createdAt: "desc" },
    });
    const to = await this.emailAddress(notification.userId);
    if (!to) {
      if (log && log.status !== "SENT")
        await this.prisma.mailLog.updateMany({
          where: { id: log.id, claimedAt: null },
          data: { status: "FAILED", error: "no e-mail address" },
        });
      return;
    }
    // the provider confirmed delivery once — that decision is final, no matter who asks again
    if (log?.status === "SENT") return;
    // exhausted attempts are the retry loop's business; a direct caller must not resurrect them
    if (log && log.attempts >= MAIL_MAX_ATTEMPTS) return;
    const attempts = (log?.attempts ?? 0) + 1;
    const claim = { claimedAt: new Date(), status: "PENDING" as const, attempts, updatedAt: new Date() };
    if (log) {
      const claimed = await this.prisma.mailLog.updateMany({
        where: {
          id: log.id,
          status: { not: "SENT" },
          OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(Date.now() - MAIL_CLAIM_STALE_MS) } }],
        },
        data: claim,
      });
      if (!claimed.count) return; // another sender is mid-attempt (or it is SENT now)
    } else {
      let lostRace = false;
      log = await this.prisma.mailLog
        .create({
          data: {
            notificationId: notification.id,
            userId: notification.userId,
            toEnc: this.cipher.encrypt(to),
            subject: `${notification.title} — ${APP_NAME}`,
            attempts,
            claimedAt: new Date(),
          },
        })
        .catch(async (e: unknown) => {
          // concurrent first attempt: the other sender's row is the answer
          if (typeof e === "object" && e && "code" in e && (e as { code?: string }).code === "P2002") {
            lostRace = true;
            return this.prisma.mailLog.findFirstOrThrow({
              where: { notificationId: notification.id },
              orderBy: { createdAt: "desc" },
            });
          }
          throw e;
        });
      if (lostRace && (log.status === "SENT" || log.claimedAt)) return;
    }
    const link = notification.link ? `${this.webUrl}/#${notification.link}` : null;
    let status: "SENT" | "FAILED" = "FAILED";
    let error: string | null = null;
    let sentAt: Date | null = null;
    try {
      const result = await this.mail.send({
        to,
        ...renderEmail(
          { kind: notification.kind, title: notification.title, body: notification.body },
          link ? { url: link } : null,
        ),
      });
      if (result.status === "SENT") {
        status = "SENT";
        sentAt = new Date();
      } else error = maskEmails(result.error ?? "provider did not confirm").slice(0, 200);
    } catch (e) {
      error = maskEmails((e as Error)?.message ?? "mail error").slice(0, 200);
    }
    await this.prisma.mailLog.update({
      where: { id: log.id },
      data: { status, error, sentAt, claimedAt: null, updatedAt: new Date() },
    });
    if (status === "FAILED")
      this.log.warn(`mail for notification ${notification.id} not sent (attempt ${attempts}): ${error}`);
  }

  /**
   * Broadcasts write their delivery rows up front (status PENDING, no attempt yet), so a restart
   * loses nothing: whatever the background loop does not finish is picked up by `retryMail`.
   */
  private async enqueueMail(rows: Notification[]): Promise<void> {
    const addresses = new Map<string, string>();
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.userId))] } },
      select: { id: true, email: true },
    });
    for (const u of users) {
      if (!u.email) continue;
      try {
        addresses.set(u.id, this.cipher.decrypt(u.email));
      } catch {
        /* unreadable sealed address: no mail for this user */
      }
    }
    const data = rows.flatMap((r) => {
      const to = addresses.get(r.userId);
      return to
        ? [
            {
              notificationId: r.id,
              userId: r.userId,
              toEnc: this.cipher.encrypt(to),
              subject: `${r.title} — ${APP_NAME}`,
              attempts: 0,
            },
          ]
        : [];
    });
    if (data.length) await this.prisma.mailLog.createMany({ data });
  }

  /**
   * Periodic retry of undelivered mail. Selection is cheap and racy by design: `sendFor` decides
   * with the `claimedAt` compare-and-set who actually sends, so two replicas (and the broadcast
   * loop running at the same time) can never double-send a row.
   */
  async retryMail(): Promise<{ retried: number }> {
    if (this.running) return { retried: 0 };
    this.running = true;
    try {
      const due = await this.prisma.mailLog.findMany({
        where: {
          status: { in: ["PENDING", "FAILED"] },
          attempts: { lt: MAIL_MAX_ATTEMPTS },
          updatedAt: { lt: new Date(Date.now() - MAIL_RETRY_MIN_AGE_MS) },
          // a live claim belongs to a sender mid-attempt; a stale one may be taken back
          OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(Date.now() - MAIL_CLAIM_STALE_MS) } }],
        },
        orderBy: { updatedAt: "asc" },
        take: MAIL_BATCH,
      });
      let retried = 0;
      for (const entry of due) {
        const notification = entry.notificationId
          ? await this.prisma.notification.findUnique({ where: { id: entry.notificationId } })
          : null;
        if (!notification) {
          await this.prisma.mailLog.updateMany({
            where: { id: entry.id, claimedAt: null },
            data: { status: "FAILED", error: "notification removed" },
          }); // claimed meanwhile → the holder writes its own verdict
          continue;
        }
        await this.sendFor(notification);
        retried += 1;
      }
      return { retried };
    } catch (e) {
      this.log.error(`mail retry failed: ${(e as Error).message}`);
      return { retried: 0 };
    } finally {
      this.running = false;
    }
  }

  // ---------- learner ----------

  async listFor(
    userId: string,
    page: number,
    pageSize: number,
    unreadOnly: boolean,
  ): Promise<{ items: NotificationDto[]; total: number }> {
    const where = { userId, ...(unreadOnly ? { readAt: null } : {}) };
    const [total, rows] = await Promise.all([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: rows.map(toNotificationDto), total };
  }

  async unreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({ where: { userId, readAt: null } });
  }

  /** Only the owner can mark a notification; returns whether something changed. */
  async markRead(userId: string, id: string): Promise<{ read: boolean }> {
    const res = await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { read: res.count > 0 };
  }

  async markAllRead(userId: string): Promise<{ count: number }> {
    const res = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { count: res.count };
  }

  // ---------- staff ----------

  async adminList(query: {
    page: number;
    pageSize: number;
    kind?: NotificationKind;
  }): Promise<{ items: AdminNotificationDto[]; total: number }> {
    const where = { ...(query.kind ? { kind: query.kind } : {}) };
    const [total, rows] = await Promise.all([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { user: { select: { fullName: true } } },
      }),
    ]);
    return {
      items: rows.map((n) => ({ ...toNotificationDto(n), userId: n.userId, userName: n.user.fullName })),
      total,
    };
  }

  /**
   * One message to every student, or to the active learners of one course. Rows are written in
   * chunks; e-mail goes out in the background so the request returns after counting recipients.
   */
  async broadcast(
    input: BroadcastInput,
    actor: PrincipalUser,
    req: RequestInfo,
  ): Promise<{ recipients: number; emailed: boolean }> {
    const audience: Prisma.UserWhereInput =
      input.audience === "ALL_STUDENTS"
        ? { role: "STUDENT", status: "ACTIVE" }
        : {
            role: "STUDENT",
            status: "ACTIVE",
            enrollments: {
              some: { courseId: input.courseId!, status: { in: ["ACTIVE", "COMPLETED"] } },
            },
          };
    const users = await this.prisma.user.findMany({
      where: audience,
      select: { id: true },
      orderBy: { createdAt: "asc" },
    });
    const email = input.email === true;
    // written in chunks; the returned rows are exactly this broadcast's recipients
    const created: Notification[] = [];
    for (let i = 0; i < users.length; i += BROADCAST_CHUNK) {
      const rows = await this.prisma.notification.createManyAndReturn({
        data: users
          .slice(i, i + BROADCAST_CHUNK)
          .map((u) => ({
            userId: u.id,
            kind: "ADMIN" as const,
            title: input.title,
            body: input.body,
            link: input.link ?? null,
          })),
      });
      created.push(...rows);
    }
    this.audit.log({
      action: AuditAction.NOTIFICATIONS_BROADCAST,
      actorId: actor.userId,
      actorName: actor.fullName,
      entityType: "notification",
      metadata: {
        audience: input.audience,
        courseId: input.courseId ?? null,
        recipients: created.length,
        email,
        title: input.title,
      },
      req,
    });
    if (email && created.length) {
      await this.enqueueMail(created);
      // background delivery, one at a time, every attempt logged by `sendFor`
      this.track(
        (async () => {
          for (const row of created) {
            try {
              await this.sendFor(row);
            } catch (e) {
              this.log.warn(`broadcast mail not sent for notification ${row.id}: ${(e as Error).message}`);
            }
          }
        })(),
      );
    }
    return { recipients: created.length, emailed: email };
  }

  async mailLog(
    page: number,
    pageSize: number,
    status?: "PENDING" | "SENT" | "FAILED",
  ): Promise<{ items: MailLogDto[]; total: number }> {
    const where = { ...(status ? { status } : {}) };
    const [total, rows] = await Promise.all([
      this.prisma.mailLog.count({ where }),
      this.prisma.mailLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: rows.map((m) => toMailLogDto(m, this.cipher)), total };
  }
}
