import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ConsoleShell } from "@/components/console/shell";
import "./console.css";

export const metadata: Metadata = {
  title: { default: "Basil & Brass RSVP console", template: "%s · Basil & Brass" },
  description:
    "A simulation console for the Basil & Brass RSVP agent: import a workbook, process guest replies, and close the event for a final headcount.",
};

export default function LabLayout({ children }: { children: ReactNode }) {
  return <ConsoleShell>{children}</ConsoleShell>;
}
