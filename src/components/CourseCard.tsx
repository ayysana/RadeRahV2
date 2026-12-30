import { Link } from "react-router-dom";
import { coursePath, type SpecialCourse } from "../lib/courses";
import { useStore } from "../lib/store";
import { fa } from "../lib/data";
import { CourseArt, Avatar, IcArrow, IcCap, IcCar, IcClock, MAJOR_ICONS, OpenBadge, Reveal } from "../lib/ui";

/* ---------- کارت دورهٔ فعال (ثبت‌نام باز) ----------
   در همهٔ صفحات به‌یک‌شکل نمایش داده می‌شود تا اولویت بصری دوره‌های فعال حفظ شود. */
export default function CourseCard({
  course, delay = 0, compact = false,
}: { course: SpecialCourse; delay?: number; compact?: boolean }) {
  const { getMajor, getCat } = useStore();
  const major = getMajor(course.majorId);
  const cat = getCat(major, course.catId);
  const Icon = major ? MAJOR_ICONS[major.icon] : IcCar;

  return (
    <Reveal delay={delay} className="h-full min-w-0">
      <Link
        to={coursePath(course)}
        className="card-hover group flex h-full flex-col overflow-hidden rounded-2xl border border-saff/30 bg-ink2"
      >
        <div className="relative h-40 shrink-0 sm:h-44">
          {course.art ? (
            <CourseArt variant={course.art} flush className="h-full" />
          ) : (
            <div className="dotgrid flex h-full items-center justify-center bg-ink2">
              <Icon className="h-16 w-16 text-turq/30 transition duration-500 group-hover:text-turq/60" />
            </div>
          )}
          <span className="absolute right-3 top-3"><OpenBadge /></span>
        </div>

        <div className="flex flex-1 flex-col p-5">
          <p className="flex flex-wrap items-center gap-x-1.5 text-[11px] font-bold text-turq">
            <span>{major?.title ?? "دورهٔ تخصصی"}</span>
            <span className="text-slate-600">/</span>
            <span className="text-slate-400">{cat?.title ?? ""}</span>
          </p>
          <h3 className="mt-1.5 font-display text-2xl leading-snug text-slate-50 transition group-hover:text-saff">
            {course.title}
          </h3>

          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-400">
            <span className="flex items-center gap-1.5"><IcClock className="h-4 w-4 text-turq" />{fa(course.hours)} ساعت آموزش</span>
            {/* the certificate claim comes from THIS course's data — not a hardcoded brand */}
            {course.certificate && (
              <span className="flex items-center gap-1.5"><IcCap className="h-4 w-4 text-turq" />{course.certificate}</span>
            )}
          </div>

          {!compact && (
            <div className="mt-4 flex items-center gap-3 rounded-xl border border-slate-800 bg-ink p-3">
              <Avatar name={course.instructor} className="h-9 w-9 shrink-0 text-[11px]" />
              <div className="min-w-0">
                <p className="truncate text-sm font-black text-slate-200">{course.instructor}</p>
                <p className="truncate text-[11px] text-slate-500">{course.instructorBio}</p>
              </div>
            </div>
          )}

          <div className="mt-auto pt-5">
            <span className="btn-saff w-full justify-center">
              مشاهدهٔ دوره و ثبت‌نام
              <IcArrow className="h-4 w-4" />
            </span>
          </div>
        </div>
      </Link>
    </Reveal>
  );
}
