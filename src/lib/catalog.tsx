/**
 * Server-backed catalogue: majors → categories → courses are loaded once from GET /catalog and
 * shared app-wide (the approved content lives in the database, not in the JS bundle any more).
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { CatalogDto, CourseDto, MajorDto } from "@raderah/shared";
import { ApiError, api } from "./api";
import { coursesOfCatFrom, coursesOfMajorFrom, getCatFrom, getMajorFrom, totalCatsOf, type Major, type SpecialCourse } from "./courses";

export type CatalogStatus = "loading" | "ready" | "error";

interface CatalogCtx {
  majors: Major[];
  courses: SpecialCourse[];
  status: CatalogStatus;
  error: string | null;
  refresh: () => Promise<CatalogStatus>;
  getMajor: (id: string | undefined) => Major | undefined;
  getCat: (major: Major | undefined, catId: string | undefined) => ReturnType<typeof getCatFrom>;
  coursesOfMajor: (majorId: string) => SpecialCourse[];
  coursesOfCat: (majorId: string, catId: string) => SpecialCourse[];
  totalCats: () => number;
}

const CatalogContext = createContext<CatalogCtx | null>(null);

/** API art enum → the lowercase illustration key the approved design uses. */
const artKey = (art: CourseDto["art"]) => (art === "ELECTRICAL" ? "electrical" : art === "PROPULSION" ? "propulsion" : undefined);

export const toSpecialCourse = (dto: CourseDto): SpecialCourse => ({
  id: dto.id,
  title: dto.title,
  majorId: dto.majorId,
  catId: dto.catId,
  hours: dto.hours,
  instructor: dto.instructor,
  instructorBio: dto.instructorBio,
  provider: dto.provider,
  certificate: dto.certificate,
  platform: dto.platform,
  link: dto.link,
  hasLink: dto.hasLink,
  art: artKey(dto.art),
  intro: dto.intro,
  outcomes: dto.outcomes,
  audience: dto.audience,
  spotCourseIds: dto.spotCourseIds,
  price: dto.price,
  status: dto.status,
  ratingAvg: dto.ratingAvg,
  ratingCount: dto.ratingCount,
  studentCount: dto.studentCount,
  enrollment: dto.enrollment,
});

export const toMajor = (dto: MajorDto): Major => ({
  id: dto.id,
  title: dto.title,
  en: dto.en,
  icon: dto.icon as Major["icon"],
  desc: dto.desc,
  cats: dto.cats.map((c) => ({ id: c.id, slug: c.slug, title: c.title, desc: c.desc })),
});

export const mapCatalog = (dto: CatalogDto): { majors: Major[]; courses: SpecialCourse[] } => ({
  majors: dto.majors.map(toMajor),
  courses: dto.courses.map(toSpecialCourse),
});

export function CatalogProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<{ majors: Major[]; courses: SpecialCourse[] }>({ majors: [], courses: [] });
  const [status, setStatus] = useState<CatalogStatus>("loading");
  const [error, setError] = useState<string | null>(null);

  const refresh = async (): Promise<CatalogStatus> => {
    try {
      setData(mapCatalog(await api<CatalogDto>("catalog")));
      setStatus("ready");
      setError(null);
      return "ready";
    } catch (e) {
      setStatus("error");
      setError((e as ApiError).message ?? "بارگذاری دوره‌ها ممکن نشد.");
      return "error";
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const value = useMemo<CatalogCtx>(
    () => ({
      ...data,
      status,
      error,
      refresh,
      getMajor: (id) => getMajorFrom(data.majors, id),
      getCat: (major, catId) => getCatFrom(major, catId),
      coursesOfMajor: (majorId) => coursesOfMajorFrom(data.courses, majorId),
      coursesOfCat: (majorId, catId) => coursesOfCatFrom(data.courses, majorId, catId),
      totalCats: () => totalCatsOf(data.majors),
    }),
    [data, status, error],
  );

  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>;
}

export function useCatalog(): CatalogCtx {
  const ctx = useContext(CatalogContext);
  if (!ctx) throw new Error("useCatalog outside CatalogProvider");
  return ctx;
}
