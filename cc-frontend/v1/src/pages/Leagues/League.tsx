import { useLayoutEffect, useRef, useState } from "react";
import { NavLink, useParams, useSearchParams } from "react-router";
import { ArrowLeft, ExternalLink, Trophy } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Spinner } from "@/components/ui/shadcn-io/spinner";
import Logo from "@/components/Logo";
import { PlayoffBracket } from "@/components/PlayoffBracket";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  useInfinitePublicMatches,
  usePublicLeague,
  usePublicMatches,
} from "@/services/hooks";
import { LiveIndicator } from "@/components/LiveIndicator";
import type {
  LeagueDivision,
  LeagueEvent,
  LeagueGroup,
  LeagueTeam,
  PublicMatch,
} from "@/services/api";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { cn } from "@/lib/utils";
import { NotFoundPage } from "@/pages/Utility/NotFoundPage";
import { LEAGUES, type League as LeagueInfo } from "./leagueData";

// A league's page, one season at a time: a tab per division, each with
// Groups, Playoffs, Events, Matches, Results and Teams tabs (Playoffs and
// Events only when it has some). Divisions are set up in Admin > Leagues.
export function League() {
  const { league: slug } = useParams();
  const league = LEAGUES.find((l) => l.slug === slug);
  if (!league) return <NotFoundPage />;
  return <LeagueContent key={league.slug} league={league} />;
}

function LeagueContent({ league }: { league: LeagueInfo }) {
  useDocumentTitle(league.title);

  // The chosen season and division live in the URL so they can be shared.
  // No season means the backend's choice (the current season, else the
  // league's most recent); no division means the first.
  const [params, setParams] = useSearchParams();
  const { data, isLoading, isFetching, error } = usePublicLeague(
    league.slug,
    params.get("season") ?? undefined,
    {
      // While a bracket match is live, poll like the home page's Live
      // Matches so its score stays current
      refetchInterval: (query) =>
        query.state.data?.divisions.some((d) =>
          d.playoffs.some((b) =>
            b.slots.some((s) => s.match?.status === "in_progress"),
          ),
        )
          ? 60_000
          : false,
    },
  );
  const divisions = data?.divisions ?? [];
  const division =
    divisions.find((d) => d.id === params.get("division")) ?? divisions[0];
  const setParam = (key: "season" | "division", value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set(key, value);
        return next;
      },
      { replace: true },
    );

  return (
    <div className="app-container mx-4 flex justify-center">
      <div className="w-full max-w-[1000px]">
        <div className="mt-4">
          <NavLink
            to="/leagues"
            className="text-muted-foreground hover:text-foreground mb-2 inline-flex items-center gap-1 text-sm"
          >
            <ArrowLeft size={14} />
            All leagues
          </NavLink>
          <div className="flex items-center gap-4">
            {league.logo && (
              <img
                src={league.logo}
                alt=""
                className={cn(
                  "size-14 shrink-0 rounded-lg object-contain sm:size-16",
                  league.logoOnLight && "bg-white/90 p-1.5",
                )}
              />
            )}
            <div className="min-w-0">
              <h1>{league.title}</h1>
              {league.fullName !== league.title && (
                <p className="text-lg font-medium">{league.fullName}</p>
              )}
            </div>
          </div>
          <hr />
        </div>

        {/* Divisions on the left, the season on the right; on phones the
            season sits above the divisions */}
        {data && data.seasons.length > 0 && (
          <div className="mt-8 flex flex-col-reverse gap-3 border-b-2 sm:flex-row sm:items-end">
            <DivisionBar
              divisions={divisions}
              selected={division?.id}
              onSelect={(id) => setParam("division", id)}
            />
            <div className="flex shrink-0 items-center gap-2 sm:mb-2">
              {isFetching && <Spinner className="size-4" />}
              <Label
                htmlFor="season"
                className="text-muted-foreground text-sm font-normal"
              >
                Season
              </Label>
              <Select
                value={data.season?.id}
                onValueChange={(id) => setParam("season", id)}
              >
                <SelectTrigger id="season" size="sm" className="w-44">
                  <SelectValue placeholder="Select a season" />
                </SelectTrigger>
                <SelectContent align="end">
                  {data.seasons.map((season) => (
                    <SelectItem key={season.id} value={season.id}>
                      {season.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}

        {isLoading ? (
          <div className="flex justify-center py-8">
            <Spinner />
          </div>
        ) : error && !data && params.get("season") ? (
          // Most likely a shared link to a season the league didn't run
          <div className="space-y-3 py-8 text-center">
            <p className="text-destructive">
              Couldn't load that season of this league.
            </p>
            <Button
              variant="outline"
              onClick={() => setParams({}, { replace: true })}
            >
              Show the latest season
            </Button>
          </div>
        ) : error && !data ? (
          <p className="text-destructive py-8 text-center">
            Failed to load this league.
          </p>
        ) : !division ? (
          <p className="text-muted-foreground py-8 text-center">
            No standings for this season yet.
          </p>
        ) : (
          <DivisionSection
            key={`${data?.season?.id}-${division.id}`}
            division={division}
            seasonId={data?.season?.id}
          />
        )}
      </div>
    </div>
  );
}

// One tab per division; scrolls sideways when they don't fit. Sits on the
// toolbar's bottom border, which the selected tab's underline covers.
function DivisionBar({
  divisions,
  selected,
  onSelect,
}: {
  divisions: LeagueDivision[];
  selected?: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Divisions"
      className="flex min-w-0 flex-1 gap-1 overflow-x-auto"
    >
      {divisions.map((d) => {
        const active = d.id === selected;
        return (
          <button
            key={d.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(d.id)}
            className={cn(
              "-mb-0.5 shrink-0 border-b-2 px-4 py-2 whitespace-nowrap transition-colors",
              active
                ? "border-primary text-foreground font-semibold"
                : "text-muted-foreground hover:text-foreground cursor-pointer border-transparent",
            )}
          >
            {d.name}
          </button>
        );
      })}
    </div>
  );
}

const TRIGGER_CLASS = "hover:text-foreground! cursor-pointer";

function DivisionSection({
  division,
  seasonId,
}: {
  division: LeagueDivision;
  seasonId?: string;
}) {
  // Open on the standings the division has: groups, else playoffs
  const first =
    division.groups.length || !division.playoffs.length ? "groups" : "playoffs";
  return (
    <section role="tabpanel" aria-label={division.name} className="mt-6 mb-10">
      <Tabs defaultValue={first}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <TabsList className="max-w-full overflow-x-auto">
            <TabsTrigger value="groups" className={TRIGGER_CLASS}>
              Groups
            </TabsTrigger>
            {/* Only once a bracket has been created */}
            {division.playoffs.length > 0 && (
              <TabsTrigger value="playoffs" className={TRIGGER_CLASS}>
                Playoffs
              </TabsTrigger>
            )}
            {division.events.length > 0 && (
              <TabsTrigger value="events" className={TRIGGER_CLASS}>
                Events
              </TabsTrigger>
            )}
            <TabsTrigger value="matches" className={TRIGGER_CLASS}>
              Matches
            </TabsTrigger>
            <TabsTrigger value="results" className={TRIGGER_CLASS}>
              Results
            </TabsTrigger>
            <TabsTrigger value="teams" className={TRIGGER_CLASS}>
              Teams
            </TabsTrigger>
          </TabsList>
          <PlatformLink url={division.url} />
        </div>
        <TabsContent value="groups">
          <GroupsView division={division} />
        </TabsContent>
        {division.playoffs.length > 0 && (
          <TabsContent value="playoffs">
            <PlayoffsView division={division} />
          </TabsContent>
        )}
        {division.events.length > 0 && (
          <TabsContent value="events">
            <EventsList events={division.events} />
          </TabsContent>
        )}
        <TabsContent value="teams">
          <TeamsList teams={division.teams} />
        </TabsContent>
        <TabsContent value="matches">
          <LiveMatches divisionId={division.id} seasonId={seasonId} />
          <DivisionMatches
            divisionId={division.id}
            seasonId={seasonId}
            kind="upcoming"
          />
        </TabsContent>
        <TabsContent value="results">
          <DivisionMatches
            divisionId={division.id}
            seasonId={seasonId}
            kind="results"
          />
        </TabsContent>
      </Tabs>
    </section>
  );
}

// The division's events that season, as cards linking to their pages
function EventsList({ events }: { events: LeagueEvent[] }) {
  const dates = (event: LeagueEvent) => {
    const start = formatEventDate(event.start_date);
    const end = formatEventDate(event.end_date);
    return start === end ? start : `${start} – ${end}`;
  };
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {events.map((event) => (
        <NavLink
          key={event.id}
          to={`/events/${event.id}`}
          className="hover:bg-muted/50 flex items-center gap-4 rounded-lg border p-3 transition-colors"
        >
          {event.picture ? (
            <img
              src={event.picture}
              alt=""
              className="size-14 shrink-0 rounded-md object-contain"
            />
          ) : (
            <span className="bg-muted flex size-14 shrink-0 items-center justify-center rounded-md">
              <Trophy className="text-muted-foreground size-6" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-lg font-semibold">{event.name}</h3>
            <p className="text-muted-foreground text-sm">{dates(event)}</p>
            {event.winner && (
              <p className="mt-1 flex items-center gap-1.5 text-sm">
                <Trophy className="size-4 shrink-0 text-yellow-500" />
                <span className="truncate">{event.winner.name}</span>
              </p>
            )}
          </div>
        </NavLink>
      ))}
    </div>
  );
}

const formatEventDate = (date: string) =>
  new Date(date).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

function PlayoffsView({ division }: { division: LeagueDivision }) {
  if (!division.playoffs.length) {
    return (
      <p className="text-muted-foreground py-4 text-center">
        No playoff brackets set up for this division yet.
      </p>
    );
  }
  return (
    <div className="space-y-8">
      {division.playoffs.map((bracket) => (
        <div key={bracket.id}>
          <h3 className="mb-2 text-xl">{bracket.name}</h3>
          <div className="overflow-x-auto">
            <PlayoffBracket bracket={bracket} />
          </div>
        </div>
      ))}
    </div>
  );
}

// The division's matches being played right now, above the upcoming ones.
// Like the home page's Live Matches, it polls so scores stay current and
// newly started matches appear.
function LiveMatches({
  divisionId,
  seasonId,
}: {
  divisionId: string;
  seasonId?: string;
}) {
  // A failed first load shows nothing: the upcoming list below reports it
  const { data, isError } = usePublicMatches(
    {
      division_id: divisionId,
      season_id: seasonId,
      status: "in_progress",
      sort: "date",
      order: "asc",
      page_size: 50,
    },
    { staleTime: 30_000, refetchInterval: 60_000 },
  );
  const matches = data?.results ?? [];
  if (!matches.length) return null;
  return (
    <div className="mb-6">
      <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-red-500">
        <LiveIndicator /> Live now
        {/* A refresh failed, so these scores are the last ones we got */}
        {isError && (
          <span className="text-muted-foreground text-xs font-normal">
            · Couldn't refresh; scores may be out of date
          </span>
        )}
      </h4>
      <ul className="divide-y rounded-lg border-2 border-red-500/40">
        {matches.map((match) => (
          <MatchRow key={match.id} match={match} />
        ))}
      </ul>
    </div>
  );
}

// One box per team (logo, rank, name), in ranking order
function TeamsList({ teams }: { teams: LeagueTeam[] }) {
  if (!teams.length) {
    return (
      <p className="text-muted-foreground rounded-lg border px-3 py-4 text-center text-sm">
        No teams in this division yet.
      </p>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {teams.map((team) => (
        <NavLink
          key={team.id}
          to={`/teams/${team.id}`}
          className="hover:bg-muted/50 flex items-center gap-3 rounded-lg border px-3 py-2.5 transition-colors"
        >
          <Logo
            src={team.picture ?? undefined}
            type="team"
            className="size-10 shrink-0 rounded-md"
          />
          <span className="bg-secondary shrink-0 rounded-md px-2 py-0.5 font-mono text-sm">
            {team.rank ? `#${team.rank}` : "NR"}
          </span>
          <span className="truncate text-lg font-semibold">{team.name}</span>
        </NavLink>
      ))}
    </div>
  );
}

// Every upcoming match, or every result, of the division that season; more
// load as you ask for them
function DivisionMatches({
  divisionId,
  seasonId,
  kind,
}: {
  divisionId: string;
  seasonId?: string;
  kind: "results" | "upcoming";
}) {
  // Scheduled matches from before today are stale, not upcoming. Today
  // starts at the visitor's local midnight, sent as an exact time so the
  // backend doesn't read it as midnight UTC
  const [today] = useState(() => {
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    return midnight.toISOString();
  });
  const {
    data,
    isLoading,
    error,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useInfinitePublicMatches({
    division_id: divisionId,
    season_id: seasonId,
    ...(kind === "results"
      ? { status: "completed", order: "desc" }
      : { status: "scheduled", order: "asc", date_from: today }),
    sort: "date",
    page_size: 25,
  });
  const matches = data?.pages.flatMap((page) => page.results) ?? [];

  if (isLoading) {
    return (
      <div className="flex justify-center py-6">
        <Spinner />
      </div>
    );
  }
  if (error) {
    return (
      <p className="text-destructive py-6 text-center">
        Failed to load matches.
      </p>
    );
  }
  if (!matches.length) {
    return (
      <p className="text-muted-foreground rounded-lg border px-3 py-6 text-center">
        {kind === "results"
          ? "No results yet this season."
          : "No upcoming matches scheduled."}
      </p>
    );
  }
  return (
    <div>
      {/* Broken up by the day each match is (or was) played */}
      <div className="space-y-6">
        {byDay(matches).map(({ day, matches }) => (
          <div key={day}>
            <h4 className="text-muted-foreground mb-2 text-sm font-semibold">
              {day}
            </h4>
            <ul className="divide-y rounded-lg border">
              {matches.map((match) => (
                <MatchRow key={match.id} match={match} />
              ))}
            </ul>
          </div>
        ))}
      </div>
      {hasNextPage && (
        <div className="mt-3 flex justify-center">
          <Button
            variant="outline"
            onClick={() => fetchNextPage()}
            disabled={isFetchingNextPage}
          >
            {isFetchingNextPage && <Spinner className="size-4" />} Load more
          </Button>
        </div>
      )}
    </div>
  );
}

// e.g. "6:00 PM"
const formatMatchTime = (date: string) =>
  new Date(date).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });

// Consecutive matches on the same local day, in the order given
function byDay(matches: PublicMatch[]) {
  const days: { day: string; matches: PublicMatch[] }[] = [];
  for (const match of matches) {
    const day = new Date(match.date).toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
    const last = days[days.length - 1];
    if (last?.day === day) last.matches.push(match);
    else days.push({ day, matches: [match] });
  }
  return days;
}

function MatchRow({ match }: { match: PublicMatch }) {
  const played = match.status === "completed";
  const live = match.status === "in_progress";
  const side = (teamId: string) =>
    played && match.winner
      ? match.winner.id === teamId
        ? "font-semibold"
        : "text-muted-foreground"
      : "";
  return (
    <li>
      <NavLink
        to={`/matches/${match.id}`}
        className="hover:bg-muted/50 flex items-center gap-2 px-3 py-2 text-sm"
      >
        <span
          className={cn(
            "flex min-w-0 flex-1 items-center justify-end gap-2",
            side(match.team1.id),
          )}
        >
          <span className="truncate">{match.team1.name}</span>
          <Logo
            type="team"
            src={match.team1.picture ?? undefined}
            alt=""
            className="size-5 shrink-0 rounded-sm"
          />
        </span>
        <span
          className={cn(
            "w-14 shrink-0 text-center font-semibold",
            live && "text-red-500",
          )}
        >
          {played || live
            ? `${match.score_team1} - ${match.score_team2}`
            : "vs"}
        </span>
        <span
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2",
            side(match.team2.id),
          )}
        >
          <Logo
            type="team"
            src={match.team2.picture ?? undefined}
            alt=""
            className="size-5 shrink-0 rounded-sm"
          />
          <span className="truncate">{match.team2.name}</span>
        </span>
        {/* The day is in the heading above; upcoming matches show the time */}
        {live ? (
          <span className="flex w-16 shrink-0 items-center justify-end gap-1 text-xs font-semibold text-red-500">
            <LiveIndicator className="size-3.5" />
            <span className="hidden sm:inline">LIVE</span>
          </span>
        ) : (
          !played && (
            <span className="text-muted-foreground hidden w-16 shrink-0 text-right text-xs sm:inline">
              {formatMatchTime(match.date)}
            </span>
          )
        )}
      </NavLink>
    </li>
  );
}

function PlatformLink({
  url,
  className,
}: {
  url: string | null;
  className?: string;
}) {
  if (!url) return null;
  return (
    <Button asChild variant="outline" size="sm" className={className}>
      <a href={url} target="_blank" rel="noopener noreferrer">
        View on Original Platform
        <ExternalLink size={14} />
      </a>
    </Button>
  );
}

function GroupsView({ division: data }: { division: LeagueDivision }) {
  if (!data.groups.length) {
    return (
      <p className="text-muted-foreground py-4 text-center">
        No groups set up for this division yet.
      </p>
    );
  }
  return (
    <>
      <div
        className={`grid gap-4 ${data.groups.length > 1 ? "md:grid-cols-2" : ""}`}
      >
        {data.groups.map((group) => (
          <GroupTable
            key={group.id}
            group={group}
            playoffSpots={data.playoff_spots}
          />
        ))}
      </div>
      {data.playoff_spots && (
        <p className="text-muted-foreground mt-3 flex items-center gap-2 text-sm">
          <span className="border-primary inline-block h-3.5 w-3.5 shrink-0 rounded-sm border-2" />
          Top {data.playoff_spots} in each group make playoffs
        </p>
      )}
    </>
  );
}

function GroupTable({
  group,
  playoffSpots,
}: {
  group: LeagueGroup;
  playoffSpots: number | null;
}) {
  const spots = Math.min(playoffSpots ?? 0, group.standings.length);
  const tableRef = useRef<HTMLDivElement>(null);
  // Where the playoff box goes: from the first row's top to the last
  // qualifying row's bottom, relative to the table wrapper
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);

  useLayoutEffect(() => {
    const wrapper = tableRef.current;
    if (!wrapper || spots === 0) return;
    const measure = () => {
      const rows = wrapper.querySelectorAll("tbody tr");
      const first = rows[0]?.getBoundingClientRect();
      const last = rows[spots - 1]?.getBoundingClientRect();
      if (!first || !last) return;
      const top = first.top - wrapper.getBoundingClientRect().top;
      setBox({ top, height: last.bottom - first.top });
    };
    // Also fires once on observe, for the initial measurement
    const observer = new ResizeObserver(measure);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [spots, group.standings]);

  return (
    <div className="rounded-lg border">
      <h3 className="bg-muted rounded-t-lg px-3 py-2 font-semibold">
        {group.name}
      </h3>
      {group.standings.length === 0 ? (
        <p className="text-muted-foreground p-3 text-sm">No teams yet.</p>
      ) : (
        <div ref={tableRef} className="relative">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-muted-foreground w-14 text-center">
                  SEED
                </TableHead>
                <TableHead className="text-muted-foreground">TEAM</TableHead>
                <TableHead className="text-muted-foreground w-10 text-center">
                  W
                </TableHead>
                <TableHead className="text-muted-foreground w-10 text-center">
                  L
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {group.standings.map((row) => (
                <TableRow key={row.team.id}>
                  <TableCell className="text-muted-foreground text-center font-mono">
                    #{row.seed}
                  </TableCell>
                  <TableCell>
                    <div className="flex min-w-0 items-center gap-2">
                      <Logo
                        src={row.team.picture ?? undefined}
                        className="h-6 w-6 shrink-0 rounded-sm"
                        alt=""
                        type="team"
                      />
                      <NavLink
                        to={`/teams/${row.team.id}`}
                        className="truncate hover:text-blue-400 hover:underline"
                      >
                        {row.team.name}
                      </NavLink>
                    </div>
                  </TableCell>
                  <TableCell className="text-center">{row.wins}</TableCell>
                  <TableCell className="text-center">{row.losses}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {spots > 0 && box && (
            <div
              aria-hidden
              className="border-primary pointer-events-none absolute inset-x-0 rounded-lg border-2"
              style={{ top: box.top, height: box.height }}
            />
          )}
        </div>
      )}
    </div>
  );
}
