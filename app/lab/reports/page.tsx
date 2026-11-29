import type { Metadata } from "next";

import { ReportsPage } from "@/components/console/pages/reports";

export const metadata: Metadata = { title: "Reports" };

export default function Page() {
  return <ReportsPage />;
}
