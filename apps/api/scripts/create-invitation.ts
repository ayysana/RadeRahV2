#!/usr/bin/env tsx
/**
 * Admin bootstrap — the only way the FIRST staff account comes into existence.
 *
 * Creates a single-use staff invitation (no password is ever generated or stored) and prints the
 * acceptance link. The invitee sets their own password + TOTP on the linked page; the link dies
 * after STAFF_INVITATION_TTL_HOURS or on first use. No e-mail is sent from here.
 *
 *   npm run admin:invite -- --email owner@example.com [--name "Name"] [--role SUPER_ADMIN] [--no-send]
 *
 * Production (tools container, after `migrate`):
 *   docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod run --rm \
 *     migrate node dist/scripts/create-invitation.js --email owner@example.com --role SUPER_ADMIN
 *
 * The token travels only through the terminal (or the invitee's mailbox with --send). Never paste
 * the link into chats, tickets or logs.
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { PrismaPg } from "@prisma/adapter-pg";
import { ROLE_LABELS, isStaffRole, type Role } from "@raderah/shared";
import { validateEnv } from "../src/config/env.js";
import { randomToken, sha256 } from "../src/common/crypto.js";
import { FieldCipher } from "../src/crypto/field-cipher.js";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { MailService } from "../src/mail/mail.service.js";
import { invitationMail } from "../src/mail/templates.js";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    name: { type: "string" },
    role: { type: "string", default: "ADMIN" },
    "base-url": { type: "string" },
    send: { type: "boolean", default: false },
  },
});

async function main(): Promise<void> {
  if (!values.email) {
    console.error('Usage: --email <address> [--name "Full name"] [--role EDITOR|ADMIN|SUPER_ADMIN] [--send]');
    process.exit(2);
  }
  const env = validateEnv({ ...process.env });
  const role = (values.role ?? "ADMIN") as Role;
  if (!isStaffRole(role) || !(role in ROLE_LABELS)) {
    console.error(`--role must be one of EDITOR | ADMIN | SUPER_ADMIN (got "${values.role}")`);
    process.exit(2);
  }
  const email = values.email.trim().toLowerCase();
  if (!/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(email)) {
    console.error("--email does not look like an e-mail address");
    process.exit(2);
  }

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL, max: 2 }) });
  try {
    const cipher = new FieldCipher(env.FIELD_ENCRYPTION_KEY);
    if (await prisma.user.findUnique({ where: { email: cipher.encrypt(email) } })) {
      console.error(`A user with this e-mail already exists. Use the admin panel to manage the account.`);
      process.exit(1);
    }
    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + env.STAFF_INVITATION_TTL_HOURS * 3_600_000);
    await prisma.$transaction([
      prisma.staffInvitation.deleteMany({ where: { email: cipher.encrypt(email), usedAt: null } }),
      prisma.staffInvitation.create({
        data: {
          email: cipher.encrypt(email),
          fullName: values.name ?? null,
          role,
          tokenHash: sha256(token),
          invitedById: null,
          expiresAt,
        },
      }),
    ]);

    const link = `${(values["base-url"] ?? env.PUBLIC_WEB_URL).replace(/\/+$/, "")}/#/staff/accept?token=${encodeURIComponent(token)}`;

    if (values.send) {
      if (env.MAIL_PROVIDER === "console") {
        console.error("--send needs MAIL_PROVIDER=smtp (or mock) — refusing to claim an e-mail was sent.");
        process.exit(1);
      }
      const delivery = await new MailService({ env }).send({
        to: email,
        ...invitationMail({
          fullName: values.name ?? email.split("@")[0]!,
          inviterName: "bootstrap",
          roleLabel: ROLE_LABELS[role],
          link,
          expiresAt,
        }),
      });
      if (delivery.status !== "SENT") {
        console.error(`Invitation stored but the e-mail was NOT delivered: ${delivery.error ?? "unknown"}`);
        process.exit(1);
      }
      console.log(
        `Invitation for ${email} (${ROLE_LABELS[role]}) stored and accepted by the mail server (${delivery.messageId}).`,
      );
      return;
    }

    console.log(
      `Invitation for ${email} (${ROLE_LABELS[role]}) stored — valid until ${expiresAt.toISOString()}.`,
    );
    console.log("Share this one-time link with the invitee over a trusted channel (it grants staff access):");
    console.log(`  ${link}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
