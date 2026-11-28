import { Construction } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Surface } from "@/components/shared/surface";
import type { PlaceholderSection } from "@/lib/navigation";

/** Honest placeholder for sections whose functionality is outside M1. */
export function PlaceholderPage({ section }: { section: PlaceholderSection }) {
  return (
    <Surface aria-labelledby="placeholder-title" className="mx-auto max-w-2xl">
      <div className="flex items-start gap-4">
        <span className="bg-accent text-accent-foreground grid size-12 shrink-0 place-items-center rounded-xl">
          <Construction className="size-6" aria-hidden="true" />
        </span>
        <div>
          <h1 id="placeholder-title" className="font-heading text-2xl font-semibold tracking-tight">
            {section.title}
          </h1>
          <p className="text-muted-foreground mt-1">{section.summary}</p>
        </div>
      </div>
      <p className="bg-warning-soft text-warning-ink mt-5 rounded-xl px-4 py-3 text-sm font-medium">
        Not available in this release. {section.availability}
      </p>
      <h2 className="mt-5 font-sans text-sm font-semibold">What will live here</h2>
      <ul className="text-muted-foreground mt-2 list-disc space-y-1 pl-5 text-sm">
        {section.planned.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <Link href="/dashboard" className={buttonVariants({ className: "mt-6" })}>
        Back to Overview
      </Link>
    </Surface>
  );
}
