import type { Metadata } from "next";

import { EventWorkspace } from "@/components/console/pages/event-workspace";

export const metadata: Metadata = { title: "Event workspace" };

export default function Page() {
  return <EventWorkspace />;
}
