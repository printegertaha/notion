"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { loginSchema } from "@/lib/auth/schemas.js";
import { apiLogin } from "@/lib/auth/authClient.js";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getSafeNextPath } from "@/lib/community/pendingIntent.js";
import LanguageToggleButton from "@/components/auth/LanguageToggleButton.jsx";

export default function LoginForm() {
  const router = useRouter();
  const { lang, setLang, t, refreshUser } = useApp();

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [nextUrl, setNextUrl] = useState("/");
  const [authSearchQuery, setAuthSearchQuery] = useState("");

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const tid = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const safe = getSafeNextPath(params.get("next"), "/");
      setNextUrl(safe);
      setAuthSearchQuery(window.location.search || "");
    }, 0);
    return () => clearTimeout(tid);
  }, []);

  const identifierRef = useRef(null);
  const passwordRef = useRef(null);

  function focusFirstError(errors) {
    if (errors.identifier?.length) identifierRef.current?.focus();
    else if (errors.password?.length) passwordRef.current?.focus();
  }

  function translateError(code) {
    return t.auth.errors[code] || code;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError("");

    const parsed = loginSchema.safeParse({ identifier, password });
    if (!parsed.success) {
      const errs = parsed.error.flatten().fieldErrors;
      setFieldErrors(errs);
      focusFirstError(errs);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const res = await apiLogin({ identifier, password });
      if (!res.ok) {
        if (res.data?.fieldErrors) {
          setFieldErrors(res.data.fieldErrors);
          focusFirstError(res.data.fieldErrors);
        } else {
          setFormError(translateError(res.data?.error || "INVALID_CREDENTIALS"));
        }
        return;
      }
      await refreshUser(res.data.user);
      router.replace(nextUrl || "/");
      router.refresh();
    } catch {
      setFormError(translateError("INVALID_CREDENTIALS"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gradient-to-r from-[#e2e2e2] to-[#c9d6ff] px-4 py-8 relative text-[#333]">
      {/* زر تبديل اللغة في الأعلى */}
      <div className="absolute top-4 end-6">
        <LanguageToggleButton lang={lang} onToggle={setLang} />
      </div>

      {/* الكارت الرئيسي */}
      <div className="w-full max-w-[768px] min-h-[480px] bg-white rounded-[30px] shadow-[0_5px_15px_rgba(0,0,0,0.25)] overflow-hidden grid grid-cols-1 md:grid-cols-2">
        {/* قسم الفورم */}
        <div className="flex flex-col items-center justify-center px-8 sm:px-10 py-12 bg-white">
          <h1 className="text-[28px] font-bold tracking-tight text-[#1a1a1a] mb-6 text-center">
            {t.auth.loginTitle}
          </h1>

          <form onSubmit={handleSubmit} noValidate className="w-full max-w-[300px] space-y-3.5">
            <div>
              <label htmlFor="login-identifier" className="sr-only">
                {t.auth.identifierLabel}
              </label>
              <input
                ref={identifierRef}
                id="login-identifier"
                name="identifier"
                type="text"
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={t.auth.identifierPlaceholder}
                aria-invalid={Boolean(fieldErrors.identifier?.length)}
                className="w-full h-[42px] rounded-[8px] bg-[#eee] px-4 text-[13px] text-[#333] placeholder:text-[#777] outline-none border border-transparent focus:border-[#512da8] focus:bg-[#f7f7f7] transition"
              />
              {fieldErrors.identifier?.[0] && (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  {translateError(fieldErrors.identifier[0])}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="login-password" className="sr-only">
                {t.auth.passwordLabel}
              </label>
              <div className="relative">
                <input
                  ref={passwordRef}
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t.auth.passwordPlaceholder}
                  aria-invalid={Boolean(fieldErrors.password?.length)}
                  className="w-full h-[42px] rounded-[8px] bg-[#eee] ps-4 pe-10 text-[13px] text-[#333] placeholder:text-[#777] outline-none border border-transparent focus:border-[#512da8] focus:bg-[#f7f7f7] transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={
                    showPassword
                      ? lang === "ar"
                        ? "إخفاء كلمة المرور"
                        : "Hide password"
                      : lang === "ar"
                      ? "إظهار كلمة المرور"
                      : "Show password"
                  }
                  className="absolute inset-y-0 end-0 flex items-center px-3 text-[#666] hover:text-[#512da8] transition cursor-pointer"
                >
                  {showPassword ? (
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="w-4 h-4"
                    >
                      <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20C7 20 2.73 16.11 1 12c.74-1.76 1.9-3.36 3.36-4.64" />
                      <path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c5 0 9.27 3.89 11 8a11.83 11.83 0 0 1-2.16 3.19" />
                      <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                  ) : (
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="w-4 h-4"
                    >
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>
              {fieldErrors.password?.[0] && (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  {translateError(fieldErrors.password[0])}
                </p>
              )}
            </div>

            {formError && (
              <div
                role="alert"
                className="rounded-[8px] border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600 text-center"
              >
                {formError}
              </div>
            )}

            <div className="pt-2 flex justify-center">
              <button
                type="submit"
                disabled={submitting}
                className="min-w-[155px] h-[40px] rounded-[8px] bg-[#512da8] hover:bg-[#432391] px-10 text-[12px] font-semibold uppercase tracking-wider text-white disabled:opacity-60 transition cursor-pointer shadow-sm"
              >
                {submitting ? t.common.loading : t.auth.loginButton}
              </button>
            </div>
          </form>
        </div>

        {/* القسم البنفسجي المنحني (التحويل لإنشاء حساب) */}
        <div className="flex flex-col items-center justify-center text-center px-8 py-12 text-white bg-gradient-to-r from-[#5c6bc0] to-[#512da8] md:rounded-ss-[150px] md:rounded-es-[100px]">
          <h2 className="text-[28px] font-bold tracking-tight mb-3">
            {t.appName}
          </h2>
          <p className="text-[14px] leading-relaxed text-white/90 max-w-[250px] mb-2">
            {t.tagline}
          </p>
          <p className="text-[13px] text-white/80 mb-6">
            {t.auth.noAccount}
          </p>
          <Link
            href={`/signup${authSearchQuery}`}
            className="inline-flex items-center justify-center min-w-[155px] h-[40px] rounded-[8px] border border-white bg-transparent hover:bg-white/15 px-10 text-[12px] font-semibold uppercase tracking-wider text-white transition"
          >
            {t.auth.goToSignup}
          </Link>
        </div>
      </div>
    </div>
  );
}