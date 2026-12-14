import type { Metadata } from "next";
import "./globals.css";
import { ToastHost, TopBar } from "./ui";

export const metadata: Metadata = {
  title: "Countersign",
  description: "Vendor approvals with legal, security and privacy review in one place.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&family=Source+Serif+4:opsz,wght@8..60,500;8..60,600&display=swap"
        />
      </head>
      <body>
        <ToastHost>
          <TopBar />
          {children}
        </ToastHost>
      </body>
    </html>
  );
}
