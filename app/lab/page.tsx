import type { Metadata } from "next";
import { LabLoader } from "@/components/lab/lab-loader";

export const metadata: Metadata = {
  title: "RSVP Evaluator — Basil & Brass",
  description:
    "Upload an event workbook, simulate invitations and replies, and close the event for a final headcount report.",
};

export default function LabPage() {
  return (
    <main id="main" className="bg-background min-h-screen">
      <LabLoader />
    </main>
  );
}
