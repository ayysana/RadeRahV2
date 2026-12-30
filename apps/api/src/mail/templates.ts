/** Minimal escaped HTML e-mail (RTL, Persian) shared by transactional mails. */
export const escapeHtml = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

const SHELL = (title: string, bodyHtml: string, preheader: string): { html: string; text: string } => {
  const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#f6f7f9;font-family:Tahoma,'Segoe UI',Arial,sans-serif;color:#1f2937">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f7f9;padding:32px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#ffffff;border-radius:12px;border:1px solid #e5e7eb">
        <tr><td style="padding:28px 28px 8px;font-size:20px;font-weight:bold">${escapeHtml(title)}</td></tr>
        <tr><td style="padding:12px 28px 28px;font-size:14px;line-height:1.9">${bodyHtml}</td></tr>
        <tr><td style="padding:14px 28px 24px;font-size:12px;color:#6b7280;border-top:1px solid #f3f4f6">
          این پیام از سمت سامانهٔ رَدِ راه ارسال شده است. اگر انتظارش نداشتی، آن را نادیده بگیر.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
  return { html, text: `${title}\n\n${preheader}` };
};

/** Button + fallback link (the raw token only ever travels inside this mail). */
const CTA = (label: string, link: string): string =>
  `<p style="margin:0 0 16px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;padding:10px 22px;border-radius:8px;font-weight:bold">${escapeHtml(label)}</a></p>
   <p style="margin:0 0 8px;font-size:13px;color:#4b5563">اگر دکمه کار نکرد، این نشانی را در مرورگر باز کن:</p>
   <p style="margin:0;word-break:break-all;font-size:12px;color:#1d4ed8"><a href="${escapeHtml(link)}" style="color:#1d4ed8">${escapeHtml(link)}</a></p>`;

const TEHRAN_DATE = new Intl.DateTimeFormat("fa-IR", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "Asia/Tehran",
});

export interface InvitationMailInput {
  fullName: string;
  inviterName: string;
  roleLabel: string;
  link: string;
  expiresAt: Date;
}

/** Staff invitation: one-time link valid until `expiresAt`; no password is included. */
export const invitationMail = (
  input: InvitationMailInput,
): { subject: string; html: string; text: string } => {
  const subject = "دعوت به همکاری در سامانهٔ رَدِ راه";
  const lines = [
    `${input.fullName} عزیز، سلام،`,
    `${input.inviterName} تو را با نقش «${input.roleLabel}» به تیم رَدِ راه دعوت کرده است.`,
    "برای فعال‌سازی حساب، روی دکمهٔ زیر بزن. در گام بعدی رمز عبور و برنامهٔ احراز هویت دو مرحله‌ای را تنظیم می‌کنی.",
    `این دعوت تا ${TEHRAN_DATE.format(input.expiresAt)} معتبر است و فقط یک‌بار استفاده می‌شود.`,
  ];
  const bodyHtml = `<p style="margin:0 0 10px">${escapeHtml(lines[0])}</p>
    <p style="margin:0 0 10px">${escapeHtml(lines[1])}</p>
    <p style="margin:0 0 20px">${escapeHtml(lines[2])}</p>
    ${CTA("فعال‌سازی حساب", input.link)}
    <p style="margin:16px 0 0;font-size:12px;color:#6b7280">${escapeHtml(lines[3])}</p>`;
  const shell = SHELL(subject, bodyHtml, lines.join("\n"));
  return { subject, html: shell.html, text: `${lines.join("\n")}\n\n${input.link}` };
};
