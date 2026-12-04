import type { Metadata } from "next";
import localFont from "next/font/local";
import { cookies } from "next/headers";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { THEME_COOKIE, parseThemePreference } from "@/lib/theme";
import "./globals.css";

const inter = localFont({
  src: "./fonts/inter-latin-variable.woff2",
  weight: "400 800",
  variable: "--font-body-var",
  display: "swap",
});

const oswald = localFont({
  src: "./fonts/oswald-latin-variable.woff2",
  weight: "400 700",
  variable: "--font-display-var",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Clubhouse by Infinite Hitting",
  description: "Operations portal for Clubhouse by Infinite Hitting.",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Applied on the server so the first paint already uses the saved theme.
  const theme = parseThemePreference((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html
      lang="en"
      data-theme={theme}
      suppressHydrationWarning
      className={`${inter.variable} ${oswald.variable}`}
    >
      <body
        className="min-h-screen bg-darkest text-text antialiased"
        suppressHydrationWarning
      >
        <ThemeProvider initialPreference={theme}>{children}</ThemeProvider>
      </body>
    </html>
  );
}
