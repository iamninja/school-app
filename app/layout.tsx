import type { Metadata, Viewport } from "next";
import { Commissioner } from "next/font/google";
import { ThemeProvider } from "next-themes";
import { Toaster } from "@/components/ui/sonner";
import { RegisterServiceWorker } from "@/components/register-service-worker";
import {
  APP_BACKGROUND_COLOR,
  APP_BACKGROUND_COLOR_DARK,
} from "@/lib/app-colors";
import "./globals.css";
import "katex/dist/katex.min.css";

// Base for the absolute URLs in metadata (og:image, twitter:image...).
// Production uses the real domain: VERCEL_URL there is the per-deployment
// *.vercel.app address, so shared links would show that instead. Previews
// keep their own deployment URL, so their images exist and match the code.
const SITE_URL = "https://www.modusmath.gr";
const defaultUrl =
  process.env.VERCEL_ENV === "production"
    ? SITE_URL
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(defaultUrl),
  title: "Modus — Φροντιστήριο Μαθηματικών | Καρδίτσα",
  description:
    "Φροντιστήριο Μαθηματικών Modus — Βάγιος Βλάχος. Ηρώων Πολυτεχνείου 3, 1ος όροφος, Καρδίτσα. Πρόγραμμα, παρουσίες και διαγωνίσματα στην πύλη του φροντιστηρίου.",
  // Installable app (PWA): the manifest itself is app/manifest.ts. iPhones
  // ignore most of the manifest and read these instead when "Add to Home
  // Screen" is used - the name under the icon, the icon itself, and that it
  // should open full-screen without Safari's bars.
  applicationName: "Modus",
  appleWebApp: {
    capable: true,
    title: "Modus",
    statusBarStyle: "default",
  },
  icons: {
    // The tab icon: the dots, with a Santa hat at Christmas
    // (app/seasonal-favicon.png/route.ts). public/favicon.ico, the same
    // dots, is there for anything that asks for /favicon.ico directly.
    icon: [{ url: "/seasonal-favicon.png", type: "image/png", sizes: "64x64" }],
    apple: "/icons/apple-touch-icon.png",
  },
};

// Colours the phone's status bar / browser chrome to match the page
// background in each theme, so the installed app looks seamless.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: APP_BACKGROUND_COLOR },
    { media: "(prefers-color-scheme: dark)", color: APP_BACKGROUND_COLOR_DARK },
  ],
};

// Commissioner ships full Greek glyph coverage (Geist is latin-only, so all
// Greek copy previously fell back to the system font).
const commissioner = Commissioner({
  variable: "--font-commissioner",
  display: "swap",
  subsets: ["latin", "greek"],
});

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="el" suppressHydrationWarning>
      <body className={`${commissioner.className} antialiased`}>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          {children}
          <Toaster />
        </ThemeProvider>
        <RegisterServiceWorker />
      </body>
    </html>
  );
}
