import { useEffect, useState } from "react";
import type { AutoTopicDto, CourseDto } from "@raderah/shared";
import { ApiError, api } from "../../lib/api";
import { useStore } from "../../lib/store";
import { IcCar, IcEdit, IcPlus, IcTrash } from "../../lib/ui";
import type { Toast } from "./Tabs";

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const empty = { id: "", title: "", desc: "", sortOrder: 0, isActive: true, courseId: "" };
type Form = typeof empty;

/**
 * «دوره‌های تخصصی خودرو» — the automotive topics of the home page and /auto (content.manage).
 * A topic is «به‌زودی» until it is linked to a course; linking an unpublished course is allowed
 * (it becomes live the moment the course is published), deleting a course only unlinks it.
 */
export default function AutoTopicsPanel({ courses, toast, canManage }: { courses: CourseDto[]; toast: Toast; canManage: boolean }) {
  const { refreshLibrary } = useStore();
  const [rows, setRows] = useState<AutoTopicDto[] | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      setRows(await api<AutoTopicDto[]>("content/auto-topics"));
    } catch (e) {
      toast((e as ApiError).message || "خواندن حوزه‌های خودرو ممکن نشد.", "err");
      setRows([]);
    }
  };
  useEffect(() => {
    void load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<void>, ok: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      await load();
      await refreshLibrary();
      toast(ok);
      setForm(null);
      setEditing(null);
    } catch (e) {
      toast((e as ApiError).message || "درخواست انجام نشد.", "err");
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (!form) return;
    const id = form.id.trim().toLowerCase();
    if (!SLUG_RE.test(id)) return toast("نشانی حوزه باید فقط حروف کوچک انگلیسی، عدد و خط تیره باشد (۲ تا ۴۰ حرف).", "err");
    if (form.title.trim().length < 2) return toast("عنوان حوزه را بنویس.", "err");
    const body = { title: form.title.trim(), desc: form.desc.trim(), sortOrder: form.sortOrder, isActive: form.isActive, courseId: form.courseId || null };
    const base = "content/auto-topics";
    if (editing) void run(() => api(`${base}/${encodeURIComponent(editing)}`, { method: "PATCH", body }), "حوزه ذخیره شد.");
    else void run(() => api(base, { method: "POST", body: { ...body, id } }), "حوزه ساخته شد.");
  };

  const remove = (t: AutoTopicDto) =>
    run(async () => {
      await api(`content/auto-topics/${encodeURIComponent(t.id)}`, { method: "DELETE" });
    }, "حوزه حذف شد.");

  return (
    <div className="mt-10 rounded-2xl border border-slate-800 bg-ink2/40 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-saff/12 text-saff">
            <IcCar className="h-5 w-5" />
          </span>
          <div>
            <h2 className="font-display text-xl text-slate-100">حوزه‌های دوره‌های تخصصی خودرو</h2>
            <p className="mt-0.5 text-xs leading-6 text-slate-500">
              حوزه‌های صفحهٔ «دوره‌های خودرو» و خانه. هر حوزه تا وقتی به یک دوره وصل نشود با «به‌زودی» نمایش داده می‌شود.
            </p>
          </div>
        </div>
        {canManage && (
          <button
            onClick={() => { setEditing(null); setForm({ ...empty }); }}
            disabled={busy}
            className="btn-saff py-2 text-sm disabled:opacity-50"
          >
            <IcPlus className="h-4 w-4" /> حوزهٔ جدید
          </button>
        )}
      </div>

      {rows === null ? (
        <p className="mt-5 text-sm text-slate-500">در حال بارگذاری…</p>
      ) : rows.length === 0 ? (
        <p className="mt-5 rounded-xl border border-dashed border-slate-700 p-8 text-center text-sm text-slate-500">حوزه‌ای ثبت نشده.</p>
      ) : (
        <div className="mt-5 space-y-2.5 overflow-x-auto">
          {rows.map((t) => {
            const live = !!t.course;
            return (
              <div key={t.id} className="flex min-w-[650px] items-center gap-3 rounded-xl border border-slate-800 bg-ink p-3.5">
                <span className={`rounded-full px-2.5 py-1 text-[10px] font-black ${t.isActive ? "bg-turq/12 text-turq" : "bg-slate-800 text-slate-400"}`}>
                  {t.isActive ? "نمایش داده می‌شود" : "غیرفعال"}
                </span>
                <span className={`rounded-full px-2.5 py-1 text-[10px] font-black ${live ? "bg-saff/12 text-saff" : "bg-slate-800 text-slate-500"}`}>
                  {live ? "دورهٔ متصل" : "به‌زودی"}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-black text-slate-100">{t.title} <span className="ml-1 font-mono text-[10px] font-normal text-slate-500" dir="ltr">{t.id}</span></p>
                  <p className="mt-0.5 text-[11px] text-slate-500">{t.desc || "بدون توضیح"}{t.course ? ` · دوره: ${t.course.title}` : ""}</p>
                </div>
                {canManage && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => { setEditing(t.id); setForm({ id: t.id, title: t.title, desc: t.desc, sortOrder: t.sortOrder, isActive: t.isActive, courseId: t.courseId ?? "" }); }}
                      disabled={busy}
                      className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-turq hover:text-turq disabled:opacity-50"
                      title="ویرایش"
                    >
                      <IcEdit className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => void remove(t)}
                      disabled={busy}
                      className="cursor-pointer rounded-lg border border-slate-700 p-2 text-slate-400 transition hover:border-coral hover:text-coral disabled:opacity-50"
                      title="حذف"
                    >
                      <IcTrash className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {form && (
        <div className="mt-5 space-y-3 rounded-xl border border-slate-700 bg-ink p-4">
          <p className="text-sm font-black text-slate-200">{editing ? `ویرایش حوزهٔ «${rows?.find((t) => t.id === editing)?.title}»` : "حوزهٔ جدید"}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">نشانی حوزه (حروف کوچک انگلیسی، عدد و خط تیره — بعداً تغییر نمی‌کند)</span>
              <input
                value={form.id}
                onChange={(e) => setForm({ ...form, id: e.target.value.toLowerCase() })}
                disabled={!!editing}
                className="inp disabled:opacity-60"
                dir="ltr"
                placeholder="brake-systems"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">عنوان حوزه</span>
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="inp" />
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">توضیح (حداکثر ۴۰۰ حرف)</span>
              <textarea value={form.desc} onChange={(e) => setForm({ ...form, desc: e.target.value })} rows={2} className="inp resize-none" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">دورهٔ متصل (خالی = به‌زودی)</span>
              <select value={form.courseId} onChange={(e) => setForm({ ...form, courseId: e.target.value })} className="inp cursor-pointer">
                <option value="">بدون دوره — نمایش «به‌زودی»</option>
                {courses.map((c) => <option key={c.id} value={c.id}>{c.title}{c.status !== "PUBLISHED" ? " (غیرمنتشرشده)" : ""}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-400">ترتیب نمایش (کوچک‌تر = بالاتر)</span>
              <input type="number" min={0} max={10_000} value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })} className="inp" dir="ltr" />
            </label>
            <label className="flex items-center gap-2 text-sm font-bold text-slate-300 sm:col-span-2">
              <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} className="h-4 w-4 accent-[#F2A93B]" />
              حوزه در سایت نمایش داده شود
            </label>
          </div>
          <div className="flex gap-2">
            <button onClick={submit} disabled={busy} className="btn-saff py-2 text-sm disabled:opacity-50">{busy ? "…" : editing ? "ذخیرهٔ تغییرات" : "ساخت حوزه"}</button>
            <button onClick={() => { setForm(null); setEditing(null); }} className="btn-ghost py-2 text-sm">انصراف</button>
          </div>
        </div>
      )}
    </div>
  );
}
