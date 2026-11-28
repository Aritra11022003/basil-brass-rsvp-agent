import type { Metadata } from "next";
import { DashboardGrid } from "@/components/dashboard/dashboard-grid";

export const metadata: Metadata = { title: "Overview — Basil & Brass" };

export default function DashboardPage() {
  return <DashboardGrid />;
}
