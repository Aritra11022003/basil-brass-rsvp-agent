import type { Metadata } from "next";
import { Fraunces } from "next/font/google";
import type { ReactNode } from "react";
import { ConsoleShell } from "@/components/console/shell";
import "./console.css";

// The display serif of the company homepage, used for page titles and key figures in the console.
const display = Fraunces({ subsets: ["latin"], variable: "--font-display" });

export const metadata: Metadata = {
  title: { default: "Basil & Brass RSVP console", template: "%s · Basil & Brass" },
  description:
    "A simulation console for the Basil & Brass RSVP agent: import a workbook, process guest replies, and close the event for a final headcount.",
};

export default function LabLayout({ children }: { children: ReactNode }) {
  return (
    <div className={display.variable}>
      <ConsoleShell>{children}</ConsoleShell>
    </div>
  );
}
