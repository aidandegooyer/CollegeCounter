import { useState } from "react";
import { cn } from "@/lib/utils";
import { builtInLeagueLogo } from "@/lib/leagueLogos";
import type { LeagueInfo } from "@/services/api";

// A league's logo: its own, else the site's built-in one for it, else its
// abbreviation in a box (or nothing, with hideMissing). A logo that fails to
// load falls through to the next. Size it with className.
export function LeagueLogo({
  league,
  className,
  hideMissing = false,
}: {
  league: LeagueInfo;
  className?: string;
  hideMissing?: boolean;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const src = [league.picture, builtInLeagueLogo(league.slug)].find(
    (url): url is string => !!url && !failed.includes(url),
  );

  if (!src) {
    if (hideMissing) return null;
    return (
      <span
        className={cn(
          "bg-muted flex shrink-0 items-center justify-center overflow-hidden rounded text-[0.6rem] font-semibold",
          className,
        )}
      >
        {league.abbreviation || league.title.slice(0, 4)}
      </span>
    );
  }
  return (
    <img
      key={src}
      src={src}
      alt=""
      onError={() => setFailed((prev) => [...prev, src])}
      className={cn(
        "shrink-0 rounded object-contain",
        // Dark logos get a light backdrop so they show on the dark theme
        league.logo_on_light && "bg-white/90 p-[6%]",
        className,
      )}
    />
  );
}
