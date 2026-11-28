"use client";

import { useEffect, useState } from "react";
import { Tile } from "@/components/shared/surface";
import { getCountdown } from "@/lib/demo/countdown";

const pad = (n: number) => String(n).padStart(2, "0");

export function Countdown({ startsAt }: { startsAt: string | null }) {
  // `now` is null until mounted so server and first client render agree ("--").
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- start the clock after mount
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const cd = now ? getCountdown(startsAt, now) : null;
  const values =
    cd?.state === "upcoming"
      ? [String(cd.days), pad(cd.hours), pad(cd.minutes), pad(cd.seconds)]
      : ["--", "--", "--", "--"];
  const labels = ["Days", "Hours", "Minutes", "Seconds"];

  let caption: string | null = null;
  if (cd?.state === "empty")
    caption = "No event date set. Use Edit to set one and start the countdown.";
  if (cd?.state === "past") caption = "The event date has passed.";

  return (
    <div>
      <dl className="grid grid-cols-4 gap-2 sm:gap-3" aria-label="Countdown to event">
        {values.map((v, i) => (
          <Tile key={labels[i]} className="px-2 py-3 text-center">
            <dd className="text-xl font-semibold tabular-nums sm:text-2xl">{v}</dd>
            <dt className="text-muted-foreground text-sm">{labels[i]}</dt>
          </Tile>
        ))}
      </dl>
      {caption && <p className="text-muted-foreground mt-2 text-sm">{caption}</p>}
    </div>
  );
}
