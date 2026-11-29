import { redirect } from "next/navigation";

// The dashboard lives at /lab. This keeps /lab/overview from being a dead end.
export default function Page() {
  redirect("/lab");
}
