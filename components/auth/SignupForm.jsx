"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signupSchema } from "@/lib/auth/schemas.js";
import { apiSignup } from "@/lib/auth/authClient.js";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getSafeNextPath } from "@/lib/community/pendingIntent.js";
import LanguageToggleButton from "@/components/auth/LanguageToggleButton.jsx";

function EyeIcon({ open }) {
  if (open) {
    return (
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
    );
  }

  return (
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
  );
}

export default function SignupForm() {
  const router = useRouter();
  const { lang, setLang, t, refreshUser } = useApp();

  const [name, setName] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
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

  const nameRef = useRef(null);
  const identifierRef = useRef(null);
  const passwordRef = useRef(null);
  const confirmRef = useRef(null);

  function focusFirstError(errors) {
    if (errors.name?.length) nameRef.current?.focus();
    else if (errors.identifier?.length) identifierRef.current?.focus();
    else if (errors.password?.length) passwordRef.current?.focus();
    else if (errors.confirmPassword?.length) confirmRef.current?.focus();
  }

  function translateError(code) {
    return t.auth.errors[code] || code;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError("");

    const parsed = signupSchema.safeParse({
      name,
      identifier,
      password,
      confirmPassword,
    });
    if (!parsed.success) {
      const errs = parsed.error.flatten().fieldErrors;
      setFieldErrors(errs);
      focusFirstError(errs);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const res = await apiSignup({
        name: parsed.data.name,
        identifier: parsed.data.identifier,
        password,
        confirmPassword,
      });
      if (!res.ok) {
        if (res.data?.fieldErrors) {
          setFieldErrors(res.data.fieldErrors);
          focusFirstError(res.data.fieldErrors);
        } else {
          setFormError(translateError(res.data?.error || "SIGNUP_FAILED"));
        }
        return;
      }
      await refreshUser(res.data.user);
      router.replace(nextUrl || "/");
      router.refresh();
    } catch {
      setFormError(translateError("SIGNUP_FAILED"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative isolate flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[var(--bg)] px-4 py-10 text-[var(--text)] transition-colors duration-200">
      {/* Background Decorations */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-40 top-[8%] h-[430px] w-[430px] rounded-full bg-[var(--surface-muted)] opacity-40 blur-[90px]"
      />

      <div
        aria-hidden="true"
        className="pointer-events-none absolute right-[8%] top-[12%] h-28 w-28 rounded-full bg-[var(--text-subtle)] opacity-[0.08] blur-2xl"
      />

      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-32 right-[20%] h-[380px] w-[380px] rounded-full bg-[var(--surface-muted)] opacity-40 blur-[100px]"
      />

      {/* App Name */}
      <Link
        href="/"
        className="absolute start-7 top-6 z-20 text-[11px] font-semibold tracking-[0.14em] text-[var(--text-muted)] transition hover:text-[var(--text)]"
      >
        {t.appName}
      </Link>

      {/* Language Toggle */}
      <div className="absolute end-6 top-5 z-20">
        <LanguageToggleButton lang={lang} onToggle={setLang} />
      </div>

      {/* Main Card */}
      <div className="relative z-10 w-full max-w-[420px] overflow-hidden rounded-[20px] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-popover)] transition-colors duration-200">
        {/* Signup Form */}
        <div className="flex flex-col items-center px-7 pb-9 pt-9 sm:px-10">
          {/* Logo Mark */}
          <div
            aria-hidden="true"
            className="mb-4 flex h-9 w-9 items-center justify-center"
          >
            <img src="/logo.png" alt="logo image" className="rounded-xs" />
          </div>

          <h1 className="text-center font-editor-serif text-[22px] font-normal tracking-tight text-[var(--text)]">
            {t.auth.signupTitle}
          </h1>

          <p className="mb-6 mt-1 text-center text-[11px] text-[var(--text-muted)]">
            {t.tagline}
          </p>

          <form
            onSubmit={handleSubmit}
            noValidate
            className="w-full max-w-[300px] space-y-3"
          >
            {/* Name */}
            <div>
              <label htmlFor="signup-name" className="sr-only">
                {t.auth.nameLabel}
              </label>

              <input
                ref={nameRef}
                id="signup-name"
                name="name"
                type="text"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t.auth.namePlaceholder}
                aria-invalid={Boolean(fieldErrors.name?.length)}
                className="h-[43px] w-full rounded-full border border-transparent bg-[var(--surface-muted)] px-4 text-[12px] text-[var(--text)] outline-none transition placeholder:text-[var(--text-placeholder)] focus:border-[var(--accent)] focus:bg-[var(--surface)]"
              />

              {fieldErrors.name?.[0] && (
                <p
                  role="alert"
                  className="mt-1.5 px-3 text-xs text-[var(--danger)]"
                >
                  {translateError(fieldErrors.name[0])}
                </p>
              )}
            </div>

            {/* Identifier */}
            <div>
              <label htmlFor="signup-identifier" className="sr-only">
                {t.auth.identifierLabel}
              </label>

              <input
                ref={identifierRef}
                id="signup-identifier"
                name="identifier"
                type="text"
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={t.auth.identifierPlaceholder}
                aria-invalid={Boolean(fieldErrors.identifier?.length)}
                className="h-[43px] w-full rounded-full border border-transparent bg-[var(--surface-muted)] px-4 text-[12px] text-[var(--text)] outline-none transition placeholder:text-[var(--text-placeholder)] focus:border-[var(--accent)] focus:bg-[var(--surface)]"
              />

              {fieldErrors.identifier?.[0] && (
                <p
                  role="alert"
                  className="mt-1.5 px-3 text-xs text-[var(--danger)]"
                >
                  {translateError(fieldErrors.identifier[0])}
                </p>
              )}
            </div>

            {/* Password */}
            <div>
              <label htmlFor="signup-password" className="sr-only">
                {t.auth.passwordLabel}
              </label>

              <div className="relative">
                <input
                  ref={passwordRef}
                  id="signup-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t.auth.passwordPlaceholder}
                  aria-invalid={Boolean(fieldErrors.password?.length)}
                  className="h-[43px] w-full rounded-full border border-transparent bg-[var(--surface-muted)] ps-4 pe-10 text-[12px] text-[var(--text)] outline-none transition placeholder:text-[var(--text-placeholder)] focus:border-[var(--accent)] focus:bg-[var(--surface)]"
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
                  className="absolute inset-y-0 end-0 flex cursor-pointer items-center px-3 text-[var(--text-subtle)] transition hover:text-[var(--text)]"
                >
                  <EyeIcon open={showPassword} />
                </button>
              </div>

              {fieldErrors.password?.[0] && (
                <p
                  role="alert"
                  className="mt-1.5 px-3 text-xs text-[var(--danger)]"
                >
                  {translateError(fieldErrors.password[0])}
                </p>
              )}
            </div>

            {/* Confirm Password */}
            <div>
              <label htmlFor="signup-confirm" className="sr-only">
                {t.auth.confirmPasswordLabel}
              </label>

              <div className="relative">
                <input
                  ref={confirmRef}
                  id="signup-confirm"
                  name="confirmPassword"
                  type={showConfirmPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={t.auth.confirmPasswordPlaceholder}
                  aria-invalid={Boolean(fieldErrors.confirmPassword?.length)}
                  className="h-[43px] w-full rounded-full border border-transparent bg-[var(--surface-muted)] ps-4 pe-10 text-[12px] text-[var(--text)] outline-none transition placeholder:text-[var(--text-placeholder)] focus:border-[var(--accent)] focus:bg-[var(--surface)]"
                />

                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  aria-label={
                    showConfirmPassword
                      ? lang === "ar"
                        ? "إخفاء تأكيد كلمة المرور"
                        : "Hide confirm password"
                      : lang === "ar"
                        ? "إظهار تأكيد كلمة المرور"
                        : "Show confirm password"
                  }
                  className="absolute inset-y-0 end-0 flex cursor-pointer items-center px-3 text-[var(--text-subtle)] transition hover:text-[var(--text)]"
                >
                  <EyeIcon open={showConfirmPassword} />
                </button>
              </div>

              {fieldErrors.confirmPassword?.[0] && (
                <p
                  role="alert"
                  className="mt-1.5 px-3 text-xs text-[var(--danger)]"
                >
                  {translateError(fieldErrors.confirmPassword[0])}
                </p>
              )}
            </div>

            {/* Form Error */}
            {formError && (
              <div
                role="alert"
                className="rounded-xl border border-[var(--danger)]/20 bg-[var(--danger-soft)] px-3 py-2 text-center text-xs text-[var(--danger)]"
              >
                {formError}
              </div>
            )}

            {/* Submit */}
            <div className="flex justify-center pt-5">
              <button
                type="submit"
                disabled={submitting}
                aria-busy={submitting || undefined}
                className="nosha-skeleton-btn h-[43px] w-full rounded-full bg-[var(--accent)] px-8 text-[12px] font-semibold tracking-wide text-white shadow-sm transition hover:bg-[var(--accent-hover)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t.auth.signupButton}
              </button>
            </div>
          </form>
        </div>

        {/* Login Link */}
        <div className="flex items-center justify-center gap-1.5 border-t border-[var(--border)] px-5 py-5 text-center">
          <p className="text-[11px] text-[var(--text-muted)]">
            {t.auth.hasAccount}
          </p>

          <Link
            href={`/login${authSearchQuery}`}
            className="text-[11px] font-semibold text-[var(--accent)] transition hover:text-[var(--accent-hover)]"
          >
            {t.auth.goToLogin}
          </Link>
        </div>
      </div>
    </div>
  );
}
