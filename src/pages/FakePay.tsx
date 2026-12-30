import { useSearchParams } from "react-router-dom";
import { apiPath, APP_NAME } from "@raderah/shared";
import { Crumbs, IcShield, Reveal } from "../lib/ui";

/**
 * DEVELOPMENT/TEST ONLY: the fake gateway's "bank page". It exists only when the API runs with
 * PAYMENT_PROVIDER=fake (refused in production) and says so loudly. Each button ends in the
 * API's fake outcome route, which then runs the real callback → verify → settle pipeline.
 */
export default function FakePay() {
  const [params] = useSearchParams();
  const authority = params.get("authority") ?? "";
  const gateway = params.get("gateway") ?? "zarinpal";
  const base = apiPath(`payments/fake/${encodeURIComponent(authority)}`);

  return (
    <section className="dotgrid pb-24 pt-28">
      <div className="mx-auto max-w-xl px-4 sm:px-6">
        <Reveal>
          <Crumbs items={[{ label: "درگاه آزمایشی" }]} />
          <div className="mt-6 rounded-2xl border border-saff/40 bg-ink2/70 p-8 text-center">
            <p className="inline-block rounded-full bg-saff/15 px-3 py-1 text-[11px] font-black text-saff">درگاه آزمایشی — هیچ پول واقعی جابه‌جا نمی‌شود</p>
            <h1 className="mt-4 font-display text-2xl text-slate-50">صفحهٔ پرداخت آزمایشی {APP_NAME}</h1>
            <p className="mt-3 text-sm leading-7 text-slate-400">
              این صفحه فقط در محیط توسعه و تست وجود دارد و نقش بانک را بازی می‌کند. با انتخاب هر دکمه، درگاه پاسخ را به سایت برمی‌گرداند و همان مسیر واقعیِ تأیید اجرا می‌شود.
            </p>
            <dl className="mt-6 grid grid-cols-2 gap-3 text-right text-xs">
              <div className="rounded-lg bg-ink p-3"><dt className="text-slate-500">درگاه</dt><dd className="mt-1 font-bold text-slate-200">{gateway}</dd></div>
              <div className="rounded-lg bg-ink p-3"><dt className="text-slate-500">مرجع پرداخت</dt><dd className="mt-1 truncate font-bold text-slate-200" dir="ltr">{authority || "—"}</dd></div>
            </dl>
            <div className="mt-6 flex flex-col gap-2">
              <a href={`${base}/pay`} className="btn-turq justify-center py-3">پرداخت موفق (ادامه)</a>
              <a href={`${base}/cancel`} className="btn-ghost justify-center">انصراف از پرداخت</a>
            </div>
            <p className="mt-6 flex items-center justify-center gap-2 text-[11px] text-slate-600"><IcShield className="h-3.5 w-3.5" /> نتیجه را فقط تأیید سرور از «درگاه» تعیین می‌کند، نه این صفحه.</p>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
