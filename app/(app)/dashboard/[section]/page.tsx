import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlaceholderPage } from "@/components/shared/placeholder-page";
import { PLACEHOLDER_SECTIONS } from "@/lib/navigation";

export function generateStaticParams() {
  return Object.keys(PLACEHOLDER_SECTIONS).map((section) => ({ section }));
}

export async function generateMetadata(
  props: PageProps<"/dashboard/[section]">,
): Promise<Metadata> {
  const { section } = await props.params;
  const s = PLACEHOLDER_SECTIONS[section];
  return { title: s ? `${s.title} — Basil & Brass` : "Not found" };
}

export default async function SectionPage(props: PageProps<"/dashboard/[section]">) {
  const { section } = await props.params;
  const config = PLACEHOLDER_SECTIONS[section];
  if (!config) notFound();
  return <PlaceholderPage section={config} />;
}
