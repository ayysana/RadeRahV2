import { Global, Module } from "@nestjs/common";
import { RateLimitService } from "./ratelimit.service.js";

@Global()
@Module({
  providers: [RateLimitService],
  exports: [RateLimitService],
})
export class RateLimitModule {}
