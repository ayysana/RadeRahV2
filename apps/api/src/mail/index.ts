export { MailModule } from "./mail.module.js";
export {
  MailService,
  ConsoleMailProvider,
  MockMailProvider,
  SmtpMailProvider,
  type MailMessage,
  type MailDeliveryResult,
  type MailProvider,
} from "./mail.service.js";
export { escapeHtml } from "./templates.js";
