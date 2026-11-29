import type { Metadata } from "next";

import { InboxPage } from "@/components/console/pages/inbox";

export const metadata: Metadata = { title: "RSVP Inbox" };

export default function Page() {
  return <InboxPage />;
}
