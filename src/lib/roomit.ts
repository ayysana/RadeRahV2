/**
 * Roomit classroom access (online course delivery).
 *
 * The meeting URL is never part of a public response. A learner with an ACTIVE/COMPLETED enrolment
 * asks GET /courses/:id/classroom, which answers `{ url }` once staff have stored the link —
 * and `url: null` until then, which the UI renders as «به‌زودی». Links go through the same
 * safeUrl() gate as every outbound URL before they reach an href.
 */
import { useEffect, useState } from "react";
import type { ClassroomDto } from "@raderah/shared";
import { api } from "./api";
import { safeUrl } from "./safeUrl";

export interface Classroom {
  status: "idle" | "loading" | "ready" | "error";
  /** validated http(s) link or null (not stored yet / not allowed by the deployment) */
  url: string | null;
  /** platform label stored on the course (e.g. «Roomit (رومیت)») */
  platform: string | null;
}

const IDLE: Classroom = { status: "idle", url: null, platform: null };
/** the last server answer for one course */
interface Entry {
  key: string;
  url: string | null;
  platform: string | null;
  failed: boolean;
}
const cache = new Map<string, ClassroomDto>();
const ready = (dto: ClassroomDto): Classroom => ({ status: "ready", url: safeUrl(dto.url ?? "") ?? null, platform: dto.platform });

/**
 * `enabled` = the viewer is enrolled in the course. Nothing is requested otherwise — the server
 * would refuse (403) and a stranger must not even learn whether a link exists.
 * A known answer is shown at once and revalidated in the background (staff may replace the link).
 */
export function useClassroom(courseId: string | undefined, enabled: boolean): Classroom {
  const [entry, setEntry] = useState<Entry | null>(null);

  useEffect(() => {
    if (!courseId || !enabled) return;
    let alive = true;
    api<ClassroomDto>(`courses/${encodeURIComponent(courseId)}/classroom`)
      .then((dto) => {
        cache.set(courseId, dto);
        if (alive) setEntry({ key: courseId, url: safeUrl(dto.url ?? "") ?? null, platform: dto.platform, failed: false });
      })
      .catch(() => {
        if (alive) setEntry({ key: courseId, url: null, platform: null, failed: true });
      });
    return () => {
      alive = false;
    };
  }, [courseId, enabled]);

  if (!courseId || !enabled) return IDLE;
  const hit = cache.get(courseId);
  if (hit) return ready(hit); // served from the last answer while the request above revalidates
  if (!entry || entry.key !== courseId) return { status: "loading", url: null, platform: null };
  return entry.failed ? { status: "error", url: null, platform: null } : { status: "ready", url: entry.url, platform: entry.platform };
}

/** forgets the cached answers (tests, sign-out) */
export const clearClassroomCache = (): void => cache.clear();
