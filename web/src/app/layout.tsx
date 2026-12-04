import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AevumGuard | Programmable tUSD8 Escrow & AI-Agent Spending Vault",
  description:
    "Non-custodial tUSD8 treasury vault, Confirmation-of-Payee guardrails, true rolling 24h limits, and milestone invoice escrow built for QDay Aevum Testnet (Chain ID 44005).",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased selection:bg-sky-500/30 selection:text-sky-100">
        {children}
      </body>
    </html>
  );
}
