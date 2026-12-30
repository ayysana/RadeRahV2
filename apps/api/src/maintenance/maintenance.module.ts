import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/index.js";
import { MaintenanceService } from "./maintenance.service.js";

/** Data hygiene tick (expired one-time codes, mail log, sessions) — see maintenance.service.ts. */
@Module({
  imports: [AuthModule],
  providers: [MaintenanceService],
})
export class MaintenanceModule {}
