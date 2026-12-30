import { z } from "zod";

/** Standard list query: page (1+) and pageSize (1–100). */
export const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

export const searchSchema = pageQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  sortBy: z.string().trim().max(40).optional(),
  order: z.enum(["asc", "desc"]).optional(),
});
export type SearchQuery = z.infer<typeof searchSchema>;
