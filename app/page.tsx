import type { Metadata } from "next";
import { Fraunces } from "next/font/google";
import { HomePage } from "@/components/site/home-page";

// The company homepage. The RSVP console is unchanged and lives at /lab.
const display = Fraunces({
  subsets: ["latin"],
  variable: "--font-display",
  style: ["normal", "italic"],
});

export const metadata: Metadata = {
  title: "Basil & Brass: thoughtful events, seamlessly managed",
  description:
    "Basil & Brass is an events agency in Pune for client dinners, corporate gatherings and offsites, with an RSVP Agent that keeps every headcount honest.",
};

export default function Page() {
  return (
    <div className={display.variable}>
      <HomePage />
    </div>
  );
}
