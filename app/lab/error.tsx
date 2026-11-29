"use client";

import { TriangleAlert } from "lucide-react";
import { Btn, EmptyState, Panel } from "@/components/console/ui";

export default function ConsoleError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <Panel bodyClassName="">
      <EmptyState
        icon={TriangleAlert}
        title="Something went wrong on this page"
        action={
          <Btn variant="primary" onClick={reset}>
            Try again
          </Btn>
        }
      >
        Your event is saved in this browser and was not changed. Try again, or open another section
        from the navigation.
      </EmptyState>
    </Panel>
  );
}
