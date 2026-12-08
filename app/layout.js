import { cookies } from "next/headers";
import { IBM_Plex_Sans_Arabic, Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { getServerSession } from "@/lib/auth/session.js";
import AppProviders from "@/components/providers/AppProviders.jsx";
import WorkspaceShellHost from "@/components/shell/WorkspaceShellHost.jsx";
import ServiceWorkerRegistrar from "@/components/shell/ServiceWorkerRegistrar.jsx";
import ForceSyncYellowDot from "@/components/shell/ForceSyncYellowDot.jsx";

const fontArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-nosha-arabic",
});

const fontSans = Inter({
  subsets: ["latin"],
  variable: "--font-nosha-sans",
});

const fontMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-nosha-mono",
});

export const metadata = {
  title: "نوشا",
  description: "نوشا — Personal Knowledge & Notes Library",
  icons: {
    icon: "/logo.png",
    shortcut: "/logo.png",
    apple: "/logo.png",
  },
};

export default async function RootLayout({ children }) {
  const cookieStore = await cookies();
  const cookieLang = cookieStore.get("nosha_lang")?.value;
  const cookieTheme = cookieStore.get("nosha_theme")?.value;
  const sessionData = await getServerSession();

  const lang =
    cookieLang === "en" || cookieLang === "ar"
      ? cookieLang
      : sessionData?.user?.preferredLang === "en"
        ? "en"
        : "ar";
  const theme = ["light", "dark", "system"].includes(cookieTheme)
    ? cookieTheme
    : sessionData?.user?.preferredTheme || "system";

  const colorSchemeContent =
    theme === "light" ? "light" : theme === "dark" ? "dark" : "light dark";

  return (
    <html
      lang={lang}
      dir={lang === "ar" ? "rtl" : "ltr"}
      data-theme={theme}
      suppressHydrationWarning
      className={`${fontArabic.variable} ${fontSans.variable} ${fontMono.variable} h-full antialiased`}
    >
      <head>
        <meta name="color-scheme" content={colorSchemeContent} />
        <link rel="icon" type="image/png" href="/logo.png" />
      </head>
      <body className="min-h-full bg-[var(--bg)] text-[var(--text)]">
        <AppProviders
          initialLang={lang}
          initialTheme={theme}
          initialUser={sessionData?.user || null}
        >
          <ServiceWorkerRegistrar />
          <WorkspaceShellHost>{children}</WorkspaceShellHost>
          <ForceSyncYellowDot />
        </AppProviders>
      </body>
    </html>
  );
}
