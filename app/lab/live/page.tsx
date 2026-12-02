import type { Metadata } from "next";

import { LivePage } from "@/components/console/pages/live";

export const metadata: Metadata = { title: "Live Events" };

export default function Page() {
  return <LivePage />;
}
