import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../prisma/index.js";
import { SessionService } from "../auth/session.service.js";

/** how often the cleanup tick runs */
export const MAINTENANCE_INTERVAL_MS = 60 * 60_000;
/** one-time codes/challenges are kept this long after they expired (a week is audit-forensics enough) */
const OTP_TTL_DAYS = 7;
/** delivery log (kept FAILED included): 90 days, then gone (attempts are capped at MAIL_MAX_ATTEMPTS) */
const MAIL_LOG_TTL_DAYS = 90;
/** sessions: the same 30-day window SessionService.pruneOld uses */
const SESSION_TTL_DAYS = 30;

/**
 * Scheduled data hygiene (B14): one-time tables grow unbounded without this — every OTP request,
 * every MFA challenge, every mail row stays forever. The tick prunes:
 *   - otp_requests / mfa_challenges older than their expiry + OTP_TTL_DAYS
 *   - mail_log rows older than MAIL_LOG_TTL_DAYS (the e-mail itself is NOT stored, only metadata)
 *   - expired/revoked sessions older than SESSION_TTL_DAYS (SessionService.pruneOld — which had
 *     no callers at all before this)
 *
 * audit_logs and wallet_transactions are deliberately NOT pruned here: both are append-only at
 * the database level (triggers) and are legal/financial records — archiving them is a deliberate
 * operator decision (docs/security.md), not a background tick.
 */
@Injectable()
export class MaintenanceService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(MaintenanceService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  onModuleInit(): void {
    // first run shortly after boot (after the pool is up), then hourly
    this.timer = setInterval(() => void this.tick(), MAINTENANCE_INTERVAL_MS);
    this.timer.unref();
    setTimeout(() => void this.tick(), 15_000).unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private olderThan(days: number): Date {
    return new Date(Date.now() - days * 86_400_000);
  }

  async tick(): Promise<{
    otp: number;
    mfaChallenges: number;
    mailLog: number;
    sessions: number;
  }> {
    if (this.running) return { otp: 0, mfaChallenges: 0, mailLog: 0, sessions: 0 };
    this.running = true;
    try {
      const [otp, mfaChallenges, mailLog, sessions] = await Promise.all([
        this.prisma.otpRequest.deleteMany({
          where: { OR: [{ expiresAt: { lt: this.olderThan(0) } }, { createdAt: { lt: this.olderThan(OTP_TTL_DAYS) } }] },
        }),
        this.prisma.mfaChallenge.deleteMany({
          where: { OR: [{ expiresAt: { lt: this.olderThan(0) } }, { createdAt: { lt: this.olderThan(OTP_TTL_DAYS) } }] },
        }),
        this.prisma.mailLog.deleteMany({ where: { createdAt: { lt: this.olderThan(MAIL_LOG_TTL_DAYS) } } }),
        this.sessions.pruneOld(SESSION_TTL_DAYS),
      ]);
      const out = {
        otp: otp.count,
        mfaChallenges: mfaChallenges.count,
        mailLog: mailLog.count,
        sessions,
      };
      if (out.otp + out.mfaChallenges + out.mailLog + out.sessions > 0)
        this.log.log(`cleanup: ${out.otp} OTP rows, ${out.mfaChallenges} MFA challenges, ${out.mailLog} mail rows, ${out.sessions} sessions pruned`);
      return out;
    } catch (e) {
      this.log.error(`cleanup tick failed: ${(e as Error).message}`);
      return { otp: 0, mfaChallenges: 0, mailLog: 0, sessions: 0 };
    } finally {
      this.running = false;
    }
  }
}
