import { Module } from "@nestjs/common";
import { UsersModule } from "../users/users.module.js";
import { AuthController } from "./auth.controller.js";
import { MfaService } from "./mfa.service.js";
import { OtpService } from "./otp.service.js";
import { SessionService } from "./session.service.js";
import { StaffInvitationsController } from "./staff-invitations.controller.js";
import { StaffAuthController } from "./staff-auth.controller.js";
import { StaffAuthService } from "./staff-auth.service.js";
import { StaffInvitationService } from "./invitations.service.js";

/**
 * Authentication module: student OTP, staff password + MFA, sessions/cookies, invitations and the
 * global guards (registered in AppModule). Exposes SessionService for the guards.
 */
@Module({
  imports: [UsersModule],
  controllers: [AuthController, StaffAuthController, StaffInvitationsController],
  providers: [OtpService, MfaService, SessionService, StaffAuthService, StaffInvitationService],
  exports: [SessionService],
})
export class AuthModule {}
