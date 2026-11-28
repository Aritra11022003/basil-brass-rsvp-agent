import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The approved reference's rounded, softly-bordered white card. */
export function Surface({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      className={cn(
        "bg-card text-card-foreground border-border rounded-2xl border p-5 sm:p-6",
        className,
      )}
      {...props}
    />
  );
}

export function SurfaceTitle({
  id,
  children,
  className,
}: {
  id?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <h2 id={id} className={cn("font-heading text-xl font-semibold tracking-tight", className)}>
      {children}
    </h2>
  );
}

/** Light blue-grey tile used for countdown and breakdown values. */
export function Tile({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("bg-surface rounded-xl", className)} {...props} />;
}
