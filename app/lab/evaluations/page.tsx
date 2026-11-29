import type { Metadata } from "next";

import { EvaluationsPage } from "@/components/console/pages/evaluations";

export const metadata: Metadata = { title: "Evaluations" };

export default function Page() {
  return <EvaluationsPage />;
}
