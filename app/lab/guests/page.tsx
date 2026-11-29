import type { Metadata } from "next";

import { GuestsPage } from "@/components/console/pages/guests";

export const metadata: Metadata = { title: "Guests" };

export default function Page() {
  return <GuestsPage />;
}
