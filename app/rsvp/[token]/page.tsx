import type { Metadata } from "next";
import { Suspense } from "react";
import { RsvpForm } from "./form";

export const metadata: Metadata = { title: "RSVP · Basil & Brass", robots: { index: false } };

async function Form({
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

export default function Page(props: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ a?: string }>;
}) {
  return (
    <Suspense fallback={null}>
      <Form params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}
