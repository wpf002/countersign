import type { Metadata } from "next";
import { IBM_Plex_Mono, Newsreader, Schibsted_Grotesk } from "next/font/google";
import "./globals.css";
import { ToastHost } from "@/components/primitives";
import { AppShell } from "@/components/shell";

const display = Newsreader({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-display", display: "swap" });
const sans = Schibsted_Grotesk({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--font-sans", display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Countersign", template: "%s · Countersign" },
  description: "Vendor approvals with legal, security and privacy review in one place.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        <ToastHost>
          <AppShell>{children}</AppShell>
        </ToastHost>
      </body>
    </html>
  );
}
