import { Module } from "@nestjs/common";
import { LicencesAdminController, SpotxController } from "./spotplayer.controllers.js";
import { LicencesService } from "./licences.service.js";
import { SpotPlayerService } from "./spotplayer.service.js";

/** Phase 3: SpotPlayer licence provider, licence lifecycle and the web player cookie-sync route. */
@Module({
  controllers: [SpotxController, LicencesAdminController],
  providers: [SpotPlayerService, LicencesService],
  exports: [SpotPlayerService, LicencesService],
})
export class SpotPlayerModule {}
