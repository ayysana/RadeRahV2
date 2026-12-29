import { useState } from "react";
import type { SchematicKind, WidgetKind } from "../lib/articles";

/* ================= ویجت‌های تعاملی مقالات =================
   بازسازی اسباب‌های تعاملی نسخهٔ HTML مقاله‌ها (article.js) به‌صورت
   کامپوننت React؛ محاسبات و متن‌ها عیناً از همان نسخه برداشته شده‌اند.
   پنل تیره روی «کاغذ» مطالعه، مطابق قالب تحریریهٔ مقاله‌هاست. */

/* قالب اعداد فارسی با حداکثر ۳ رقم اعشار — مثل نسخهٔ مرجع */
const fmt = (n: number): string => n.toLocaleString("fa-IR", { maximumFractionDigits: 3 });

/* ---------- قاب مشترک پنل ---------- */
function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-inkp p-4 text-slate-100 shadow-lg shadow-inkp/25 sm:p-6">
      {children}
    </div>
  );
}

const Slider = (p: React.InputHTMLAttributes<HTMLInputElement>) => (
  <input type="range" dir="ltr" className="rr-range" {...p} />
);

/* ---------- ۱) افت ولتاژ بر حسب جریان (مقالهٔ استارت) ---------- */
function VoltDropViz() {
  const [amp, setAmp] = useState(150);
  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-slate-300">
        <label htmlFor="rr-amp">جریان</label>
        <span><b className="text-[#ffdc99]">{fmt(amp)}</b> آمپر</span>
      </div>
      <Slider id="rr-amp" min={1} max={150} step={1} value={amp}
        onChange={(e) => setAmp(Number(e.target.value))} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-slate-300">
        <span>افت ولتاژ</span>
        <span><b className="text-[#ffdc99]">{fmt(amp * 0.02)}</b> ولت</span>
      </div>
    </Panel>
  );
}

/* ---------- ۲) نسبت دور موتور به سرعت (مقالهٔ کلاچ) ---------- */
function RpmViz() {
  const [rpm, setRpm] = useState(3000);
  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-slate-300">
        <label htmlFor="rr-rpm">دور موتور</label>
        <span><b className="text-[#ffdc99]">{fmt(rpm)}</b> دور در دقیقه</span>
      </div>
      <Slider id="rr-rpm" min={1500} max={3000} step={100} value={rpm}
        onChange={(e) => setRpm(Number(e.target.value))} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-slate-300">
        <span>سرعت مورد انتظار</span>
        <span><b className="text-[#ffdc99]">{fmt(rpm * 0.03)}</b> کیلومتر بر ساعت</span>
      </div>
    </Panel>
  );
}

/* ---------- ۳) مقایسهٔ گشتاور چرخ در دو دنده (مقالهٔ گشتاور) ---------- */
function TorqueViz() {
  const [torque, setTorque] = useState(180);
  const [equal, setEqual] = useState(false);
  const w = equal ? 720 : torque * 5.4;
  const d = (w / 720 - 1) * 100;
  return (
    <Panel>
      <label htmlFor="rr-tor" className="text-sm font-bold leading-7 text-slate-300">
        گشتاور موتور در دنده سه: <b className="text-[#ffdc99]">{equal ? "۴۰۰ ÷ ۳" : fmt(torque)}</b> نیوتن‌متر
      </label>
      <Slider id="rr-tor" min={100} max={220} step={1} value={equal ? 133 : torque}
        onChange={(e) => { setTorque(Number(e.target.value)); setEqual(false); }} />
      <button
        type="button"
        onClick={() => { setTorque(133); setEqual(true); }}
        className="mt-2 cursor-pointer rounded-lg bg-[#f4f0e7] px-4 py-1.5 text-sm font-bold text-inkp transition hover:bg-white"
      >
        نمایش نقطهٔ سربه‌سر
      </button>

      <p className="mt-4 text-xs font-bold text-slate-400">مجموع گشتاور چرخ‌ها، به نیوتن‌متر</p>
      <div className="mt-2 space-y-2.5">
        <div>
          <div className="mb-1 flex items-center justify-between text-xs font-bold text-slate-300">
            <span>دندهٔ چهار</span><span className="text-[#dfb87b]">{fmt(720)}</span>
          </div>
          <div className="h-3.5 w-full overflow-hidden rounded bg-white/10">
            <div className="h-full rounded bg-[#dfb87b]" style={{ width: "60%" }} />
          </div>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between text-xs font-bold text-slate-300">
            <span>دندهٔ سه</span><span className="text-[#56d7c8]">{fmt(w)}</span>
          </div>
          <div className="h-3.5 w-full overflow-hidden rounded bg-white/10">
            <div className="h-full rounded bg-[#56d7c8] transition-all" style={{ width: `${Math.min(100, w / 12)}%` }} />
          </div>
        </div>
      </div>

      <p aria-live="polite" className="mt-4 rounded-lg bg-white/10 px-3 py-2 text-sm font-bold text-[#ffdc99]">
        {equal
          ? "در نقطهٔ سربه‌سر، گشتاور چرخ‌ها در هر دو دنده ۷۲۰ نیوتن‌متر است. لغزنده نزدیک‌ترین مقدار صحیح را نشان می‌دهد."
          : `نیروی پیش‌ران در دندهٔ سه ${fmt(Math.round(Math.abs(d) * 10) / 10)}٪ ${d > 0 ? "بیشتر" : "کمتر"} است.`}
      </p>
      <p className="mt-3 text-xs leading-6 text-slate-400">
        دو حالت را در یک سرعت جاده مقایسه می‌کنیم. لغزنده مشخصهٔ موتور فرضی را تغییر می‌دهد، نه موقعیت پدال گاز را.
      </p>
    </Panel>
  );
}

/* ---------- ۴) ولتاژ، جریان و تلفات سیم (مقالهٔ ۱۲ ولت) ---------- */
function HeaterViz() {
  const [volt, setVolt] = useState(12);
  const amp = 1200 / volt;
  const loss = amp * amp * 0.002;
  const drop = amp * 0.002;
  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label htmlFor="rr-volt" className="text-sm font-bold text-slate-300">ولتاژ دو سر گرم‌کن</label>
        <select
          id="rr-volt"
          value={volt}
          onChange={(e) => setVolt(Number(e.target.value))}
          className="cursor-pointer rounded-lg border-0 bg-[#f4f0e7] px-4 py-1.5 text-sm font-bold text-inkp outline-none"
        >
          <option value={6}>۶ ولت</option>
          <option value={12}>۱۲ ولت</option>
          <option value={24}>۲۴ ولت</option>
          <option value={48}>۴۸ ولت</option>
        </select>
      </div>

      <div aria-live="polite" className="mt-5 space-y-4 text-sm font-bold">
        <div>
          <div className="mb-1 flex items-center justify-between text-slate-300">
            <span>جریان سیم</span>
            <span><b className="text-[#ffdc99]">{fmt(amp)}</b> آمپر</span>
          </div>
          <div className="h-3.5 w-full overflow-hidden rounded bg-white/10">
            <div className="h-full rounded bg-[#56d7c8] transition-all" style={{ width: `${amp / 2}%` }} />
          </div>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between text-slate-300">
            <span>تلفات سیم</span>
            <span><b className="text-[#ffdc99]">{fmt(loss)}</b> وات</span>
          </div>
          <div className="h-3.5 w-full overflow-hidden rounded bg-white/10">
            <div className="h-full rounded bg-[#dfb87b] transition-all" style={{ width: `${(amp * amp) / 400}%` }} />
          </div>
        </div>
        <div className="flex items-center justify-between text-slate-300">
          <span>افت ولتاژ مسیر</span>
          <span><b className="text-[#ffdc99]">{fmt(drop)}</b> ولت</span>
        </div>
      </div>

      <p className="mt-4 text-xs leading-6 text-slate-400">
        مقاومت فرضی کل مسیر: ۲ میلی‌اهم. هر نوار نسبت به مقدار خودش در حالت ۶ ولت رسم شده است. منبع باید افت مسیر را هم جبران کند.
      </p>
    </Panel>
  );
}

/* ---------- ۵) شماتیک اتصال سری سلول‌ها (مقالهٔ ۱۲ ولت) ---------- */
function CellsSchematic() {
  return (
    <figure className="rr-fig">
      <svg
        viewBox="0 0 660 292"
        role="img"
        aria-label="سه سلول سری دو ولتی، شش ولت و شش سلول سری دو ولتی، دوازده ولت می‌سازند."
        direction="ltr"
        className="mx-auto block h-auto w-full max-w-[660px]"
      >
        <defs>
          <g id="rrcell">
            <rect fill="#fff" height="72" rx="10" stroke="#159a9c" strokeWidth="2" width="72" />
            <text fill="#172536" fontFamily="sans-serif" fontSize="24" textAnchor="middle" x="36" y="45">2 V</text>
          </g>
          <g id="rrthree">
            <use href="#rrcell" />
            <use href="#rrcell" x="84" />
            <use href="#rrcell" x="168" />
          </g>
        </defs>
        <rect fill="#f4f0e7" height="292" width="660" />
        <path d="M26 94H306 M26 204H558" stroke="#172536" strokeWidth="5" fill="none" />
        <use href="#rrthree" x="46" y="58" />
        <use href="#rrthree" x="46" y="168" />
        <use href="#rrthree" x="298" y="168" />
        <g fill="#172536" fontFamily="sans-serif" fontSize="30" fontWeight="bold">
          <text x="323" y="104">6 V</text>
          <text x="572" y="214">12 V</text>
          <text x="15" y="77">−</text>
          <text x="15" y="187">−</text>
          <text x="290" y="77">+</text>
          <text x="542" y="187">+</text>
        </g>
      </svg>
    </figure>
  );
}

/* ---------- توزیع‌کنندهٔ ویجت بر اساس نوع مقاله ---------- */
export function ArticleWidget({ kind }: { kind: WidgetKind }) {
  switch (kind) {
    case "voltdrop": return <VoltDropViz />;
    case "rpm": return <RpmViz />;
    case "torque": return <TorqueViz />;
    case "heater": return <HeaterViz />;
    default: return null;
  }
}

export function ArticleSchematic({ kind }: { kind: SchematicKind }) {
  switch (kind) {
    case "cells": return <CellsSchematic />;
    default: return null;
  }
}
