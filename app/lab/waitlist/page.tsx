import type { Metadata } from "next";

import { WaitlistPage } from "@/components/console/pages/waitlist";

export const metadata: Metadata = { title: "Waitlist" };

export default function Page() {
  return <WaitlistPage />;
}
