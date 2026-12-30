/**
 * Phase 7 — notifications, mail log and the contact inbox (typed client helpers + labels).
 * The server decides what is "sent": the mail log shows the provider's confirmation per attempt.
 */
import type {
  BroadcastInput,
  ContactMessageDto,
  ContactStatus,
  MailLogDto,
  MailStatus,
  NotificationDto,
  NotificationKind,
  AdminNotificationDto,
} from "@raderah/shared";
import { api, apiPaged } from "./api";
import { fa } from "./data";

export const NOTIFICATION_LABEL: Record<NotificationKind, string> = {
  PAYMENT_PAID: "شارژ کیف پول",
  ORDER_DELIVERED: "سفارش آماده",
  REVIEW_DECIDED: "نظر من",
  REFUND: "استرداد",
  WELCOME_BONUS: "هدیهٔ خوش‌آمدگویی",
  ADMIN: "اطلاعیه",
};

/** icon colour per kind (matches the palette of the dashboard cards) */
export const NOTIFICATION_TONE: Record<NotificationKind, string> = {
  PAYMENT_PAID: "bg-saff/12 text-saff",
  ORDER_DELIVERED: "bg-turq/12 text-turq",
  REVIEW_DECIDED: "bg-pine/30 text-turq",
  REFUND: "bg-coral/12 text-coral",
  WELCOME_BONUS: "bg-saff/12 text-saff",
  ADMIN: "bg-slate-700/60 text-slate-100",
};

export const MAIL_STATUS_LABEL: Record<MailStatus, string> = {
  PENDING: "در انتظار",
  SENT: "ارسال شد",
  FAILED: "ناموفق",
};

export const MAIL_STATUS_TONE: Record<MailStatus, string> = {
  PENDING: "bg-saff/12 text-saff",
  SENT: "bg-turq/12 text-turq",
  FAILED: "bg-coral/12 text-coral",
};

export const CONTACT_STATUS_LABEL: Record<ContactStatus, string> = {
  NEW: "جدید",
  READ: "خوانده‌شده",
  ARCHIVED: "بایگانی",
};

/** «همین حالا»، «۵ دقیقه پیش»، «۳ روز پیش» … (server timestamps are ISO strings) */
export const relTime = (iso: string, now: number = Date.now()): string => {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "همین حالا";
  const m = Math.floor(s / 60);
  if (m < 60) return `${fa(m)} دقیقه پیش`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${fa(h)} ساعت پیش`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${fa(d)} روز پیش`;
  return new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium" }).format(Date.parse(iso));
};

/* ───────────── learner ───────────── */

export const myNotifications = (page: number, unreadOnly: boolean) =>
  apiPaged<NotificationDto>("me/notifications", { query: { page, pageSize: 20, unreadOnly } });

export const unreadCount = () => api<{ unread: number }>("me/notifications/unread-count");

export const markRead = (id: string) =>
  api<{ read: boolean }>(`me/notifications/${id}/read`, { method: "POST", body: {} });

export const markAllRead = () => api<{ count: number }>("me/notifications/read-all", { method: "POST", body: {} });

/* ───────────── staff ───────────── */

export const adminNotifications = (page: number, kind?: NotificationKind) =>
  apiPaged<AdminNotificationDto>("admin/notifications", { query: { page, pageSize: 20, kind } });

export const broadcast = (input: BroadcastInput) =>
  api<{ recipients: number; emailed: boolean }>("admin/notifications", { method: "POST", body: input });

export const mailLog = (page: number, status?: MailStatus) =>
  apiPaged<MailLogDto>("admin/mail", { query: { page, pageSize: 20, status } });

export const contactMessages = (page: number, status?: ContactStatus, q?: string) =>
  apiPaged<ContactMessageDto>("admin/messages", { query: { page, pageSize: 20, status, q } });

export const setContactStatus = (id: string, status: ContactStatus) =>
  api<ContactMessageDto>(`admin/messages/${id}`, { method: "PATCH", body: { status } });

/* ───────────── public ───────────── */

export interface ContactInput {
  name: string;
  email: string;
  subject: string;
  body: string;
}

export const submitContact = (input: ContactInput) =>
  api<{ accepted: true }>("contact", { method: "POST", body: input });
