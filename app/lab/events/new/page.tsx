import type { Metadata } from "next";
import { CreateEventPage } from "@/components/console/pages/events";

export const metadata: Metadata = { title: "Create event" };

export default function Page() {
  return <CreateEventPage />;
}
