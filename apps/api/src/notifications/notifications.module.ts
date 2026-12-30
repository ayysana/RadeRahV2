import { Module } from "@nestjs/common";
import { ContactService } from "./contact.service.js";
import { NotificationsAdminController, NotificationsController } from "./notifications.controllers.js";
import { NotificationsService } from "./notifications.service.js";

/** Phase 7: in-app notifications, mail delivery log with retries, contact-message inbox. */
@Module({
  controllers: [NotificationsController, NotificationsAdminController],
  providers: [NotificationsService, ContactService],
  exports: [NotificationsService, ContactService],
})
export class NotificationsModule {}
