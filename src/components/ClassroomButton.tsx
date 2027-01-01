import { useClassroom } from "../lib/roomit";
import { SoonBadge } from "../lib/ui";

/**
 * «ورود به کلاس» for an enrolled learner. The Roomit link comes from the enrolment-gated
 * classroom endpoint (useClassroom); until staff store it the button is not rendered — or, with
 * `showPending`, a muted «به‌زودی» marker tells the learner the class is not open yet.
 */
export default function ClassroomButton({
  courseId,
  compact = false,
  showPending = false,
}: {
  courseId: string;
  compact?: boolean;
  showPending?: boolean;
}) {
  const classroom = useClassroom(courseId, true);
  if (!classroom.url) {
    if (!showPending) return null;
    return (
      <span className="inline-flex cursor-default items-center gap-2 rounded-xl border border-slate-700 bg-ink px-3 py-2 text-xs font-bold text-slate-500" title="لینک کلاس هنوز ثبت نشده است">
        ورود به کلاس <SoonBadge className="!px-2 !py-0.5 !text-[10px]" />
      </span>
    );
  }
  return (
    <a
      href={classroom.url}
      target="_blank"
      rel="noopener noreferrer"
      className={compact ? "btn-turq shrink-0 justify-center px-4 py-2 text-xs" : "btn-turq justify-center text-sm"}
    >
      ورود به کلاس
    </a>
  );
}
