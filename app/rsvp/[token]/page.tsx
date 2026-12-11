import type { Metadata } from "next";
import { RsvpForm } from "./form";

export const metadata: Metadata = { title: "RSVP · Basil & Brass", robots: { index: false } };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ a?: string }>;
}) {
  const { token } = await params;
  const { a } = await searchParams;
  return <RsvpForm token={token} initial={a === "no" ? "no" : "yes"} />;
}
