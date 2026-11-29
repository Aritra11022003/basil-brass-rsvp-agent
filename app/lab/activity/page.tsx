import type { Metadata } from "next";
import { Suspense } from "react";
import { ActivityPage } from "@/components/console/pages/activity";

export const metadata: Metadata = { title: "Live Activity" };

export default function Page() {
  return (
    <Suspense fallback={<p className="bb-muted">Loading activity…</p>}>
      <ActivityPage />
    </Suspense>
  );
}
