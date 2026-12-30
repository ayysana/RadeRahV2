import { Module } from "@nestjs/common";
import { SpotPlayerModule } from "../spotplayer/index.js";
import { UsersAdminController } from "./users.admin.controller.js";
import { UsersService } from "./users.service.js";

@Module({
  imports: [SpotPlayerModule],
  controllers: [UsersAdminController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
