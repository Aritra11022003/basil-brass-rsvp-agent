"use client";

import dynamic from "next/dynamic";

// The evaluator keeps its event in this browser's storage, so it renders on the client only (no server/client mismatch).
const LabApp = dynamic(() => import("./lab-app").then((m) => m.LabApp), {
  ssr: false,
  loading: () => <p className="text-muted-foreground p-6 text-sm">Loading the evaluator…</p>,
});

export function LabLoader() {
  return <LabApp />;
}
