import { lazy, Suspense } from "react";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import { AuthProvider } from "./lib/auth";
import { CatalogProvider } from "./lib/catalog";
import { StoreProvider } from "./lib/store";
import Home from "./pages/Home";
import { CatPage, CoursePage, Courses, MajorPage } from "./pages/Courses";
import Auto from "./pages/Auto";
import { ArticleDetail, LearnArticles, LearnFiles, LearnHome } from "./pages/Learn";
import MajorsComingSoon from "./pages/ComingSoon";
import Contact from "./pages/Contact";
import { Privacy, Terms } from "./pages/Legal";
import { CompleteProfile, Login, Signup } from "./pages/Auth";
import { StaffAccept, StaffLogin } from "./pages/StaffAuth";
import Dashboard from "./pages/Dashboard";
import Checkout from "./pages/Checkout";
import PayResult from "./pages/PayResult";
import { InvoiceDetail, Invoices } from "./pages/Invoices";
import Notifications from "./pages/Notifications";
import Admin from "./pages/Admin";
import Watch from "./pages/Watch";

/**
 * The fake gateway's "bank page" exists only where the fake gateway can: development builds and
 * the dedicated e2e build (`vite build --mode e2e`). Both conditions are statically replaced at
 * build time, so a real production bundle carries none of it — the dynamic import is dead code
 * there — while the Playwright journey against PAYMENT_PROVIDER=fake keeps working (the e2e
 * webServer builds with --mode e2e; a stray visitor of #/pay/fake in production gets the SPA).
 */
const fakeGatewayBuild = import.meta.env.DEV || import.meta.env.MODE === "e2e";
const FakePay = fakeGatewayBuild ? lazy(() => import("./pages/FakePay")) : null;

export default function App() {
  return (
    <AuthProvider>
      <CatalogProvider>
      <StoreProvider>
        <HashRouter>
          <Layout>
            <Routes>
            <Route path="/" element={<Home />} />
            {/* ساختار درختی دوره‌های تخصصی: رشته ← شاخه ← دوره */}
            <Route path="/courses" element={<Courses />} />
            <Route path="/courses/:majorId" element={<MajorPage />} />
            <Route path="/courses/:majorId/:catId" element={<CatPage />} />
            <Route path="/courses/:majorId/:catId/:courseId" element={<CoursePage />} />
            {/* درس‌های یک دورهٔ ثبت‌نام‌شده (پخش‌کنندهٔ اسپات‌پلیر + پیشرفت) */}
            <Route path="/courses/:majorId/:catId/:courseId/watch" element={<Watch />} />
            {/* دوره‌های تخصصی خودرو (حوزه‌های آینده) */}
            <Route path="/auto" element={<Auto />} />
            {/* فایل‌ها و مطالب آموزشی */}
            <Route path="/learn" element={<LearnHome />} />
            <Route path="/learn/files" element={<LearnFiles />} />
            <Route path="/learn/articles" element={<LearnArticles />} />
            <Route path="/learn/articles/:id" element={<ArticleDetail />} />
            {/* معرفی رشته‌ها — در حال آماده‌سازی */}
            <Route path="/seminars" element={<MajorsComingSoon />} />
            <Route path="/contact" element={<Contact />} />
            {/* شرایط و حریم خصوصی — لازمهٔ انتشار و پیش‌نیاز فعال‌سازی پرداخت */}
            <Route path="/terms" element={<Terms />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            {/* تکمیل نام برای حساب‌های تازه (پس از ورود با کد) */}
            <Route path="/profile/complete" element={<CompleteProfile />} />
            {/* کارمندان: ایمیل + رمز عبور + احراز هویت دو مرحله‌ای */}
            <Route path="/staff/login" element={<StaffLogin />} />
            <Route path="/staff/accept" element={<StaffAccept />} />
            <Route path="/dashboard" element={<Dashboard />} />
            {/* ───── پرداخت (فاز ۵) ───── */}
            <Route path="/checkout" element={<Checkout />} />
            <Route path="/pay/result" element={<PayResult />} />
            {FakePay && (
              <Route
                path="/pay/fake"
                element={
                  <Suspense fallback={null}>
                    <FakePay />
                  </Suspense>
                }
              />
            )}
            <Route path="/notifications" element={<Notifications />} />
            <Route path="/me/invoices" element={<Invoices />} />
            <Route path="/me/invoices/:id" element={<InvoiceDetail />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Layout>
        </HashRouter>
      </StoreProvider>
      </CatalogProvider>
    </AuthProvider>
  );
}
