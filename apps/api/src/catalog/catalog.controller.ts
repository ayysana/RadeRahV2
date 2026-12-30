import { Controller, Get, Param, Query } from "@nestjs/common";
import { z } from "zod";
import { ok, pageQuerySchema, zodPipe } from "../common/index.js";
import { OptionalUser, Public } from "../auth/principal.js";
import { CatalogService } from "./catalog.service.js";

const idParamsSchema = z.object({ id: z.string().trim().min(1).max(60) });

/** Public catalog (read-only). Visibility is enforced server-side on every query. */
@Public()
@Controller()
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  /** Everything the SPA needs for navigation: majors (with categories) + published courses. */
  @Get("catalog")
  async catalog() {
    return ok(await this.catalogService.catalog());
  }

  @Get("search")
  async search(@Query(zodPipe(z.object({ q: z.string().trim().max(100) }))) query: { q: string }) {
    return ok(await this.catalogService.search(query.q));
  }

  @Get("courses/:id")
  async course(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @OptionalUser() user?: { userId: string; role: string },
  ) {
    const staff = !!user && user.role !== "STUDENT"; // drafts stay invisible to students here
    return ok(await this.catalogService.course(params.id, user?.userId, staff));
  }

  @Get("courses/:id/reviews")
  async reviews(
    @Param(zodPipe(idParamsSchema)) params: { id: string },
    @Query(zodPipe(pageQuerySchema)) query: { page: number; pageSize: number },
  ) {
    const { items, meta } = await this.catalogService.reviews(params.id, query.page, query.pageSize);
    return ok(items, meta);
  }
}
