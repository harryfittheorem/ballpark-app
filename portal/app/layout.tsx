import type { Metadata } from "next";
import localFont from "next/font/local";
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

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${inter.variable} ${oswald.variable}`}
    >
      <body
        className="min-h-screen bg-darkest text-[#1a1a1a] antialiased"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
