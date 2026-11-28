import { Leaf } from "lucide-react";
import Link from "next/link";

export function BrandMark() {
  return (
    <Link
      href="/dashboard"
      className="focus-visible:ring-ring/50 flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-3"
      aria-label="Basil & Brass — go to dashboard"
    >
      <span className="bg-primary text-primary-foreground grid size-9 place-items-center rounded-xl">
        <Leaf className="size-5" aria-hidden="true" />
      </span>
      <span className="text-lg font-semibold tracking-tight whitespace-nowrap">
        Basil &amp; Brass
      </span>
    </Link>
  );
}
