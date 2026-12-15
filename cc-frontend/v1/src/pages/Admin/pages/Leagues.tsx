import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  ExternalLink,
  Flag,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/shadcn-io/spinner";
import { cn } from "@/lib/utils";
import {
  createDivision,
  deleteDivision,
  fetchLeagueDivisions,
  orderDivisions,
  updateDivision,
  type Division,
} from "@/services/api";
import { LEAGUES, type League } from "@/pages/Leagues/leagueData";
import {
  Empty,
  Field,
  ListPanel,
  ListRow,
  Loading,
  LoadError,
  MasterDetail,
  PageHeader,
  Panel,
  Pill,
  SaveBar,
} from "../components/ui";
import { CompetitionSelect, EventSelect } from "../components/selects";
import { DivisionSeasonEditor } from "../components/DivisionSeasonEditor";
import {
  useAdminCompetitions,
  useAdminEvents,
  useRefresh,
} from "../lib/queries";
import { useDraft } from "../lib/persist";
import { useConfirm, useToast } from "../lib/feedback";
import { apiError, formatDate, plural } from "../lib/format";

const divisionsKey = (league: string) =>
  ["admin", "divisions", league] as const;

// Each league's page (/leagues/<slug>) shows its divisions. A division takes
// its teams and matches from one or more competitions (and any events), and
// has groups and playoff brackets each season.
export default function LeaguesPage() {
  const { league: slug, divisionId } = useParams();
  const selected = LEAGUES.find((league) => league.slug === slug);

  return (
    <>
      <PageHeader title="Leagues" />
      <MasterDetail
        showDetail={!!slug}
        backTo="/admin/leagues"
        list={
          <ListPanel
            header={
              <p className="text-muted-foreground px-1 text-xs">
                Pick a league to set up its divisions.
              </p>
            }
          >
            {LEAGUES.map((league) => (
              <ListRow
                key={league.slug}
                to={`/admin/leagues/${league.slug}`}
                active={league.slug === slug}
              >
                <div className="flex items-center gap-2 py-1">
                  <LeagueLogo league={league} />
                  <span className="truncate text-sm font-medium">
                    {league.title}
                  </span>
                </div>
              </ListRow>
            ))}
          </ListPanel>
        }
        detail={
          selected ? (
            <LeagueDivisions
              key={selected.slug}
              league={selected}
              divisionId={divisionId}
            />
          ) : slug ? (
            <Empty title="No such league" />
          ) : (
            <Empty icon={<Flag />} title="Choose a league">
              Its divisions show here.
            </Empty>
          )
        }
      />
    </>
  );
}

function LeagueLogo({ league }: { league: League }) {
  return league.logo ? (
    <img
      src={league.logo}
      alt=""
      className={cn(
        "size-7 shrink-0 rounded object-contain",
        league.logoOnLight && "bg-white/90 p-0.5",
      )}
    />
  ) : (
    <div className="bg-muted flex size-7 shrink-0 items-center justify-center rounded text-[10px] font-bold">
      {league.abbreviation}
    </div>
  );
}

function LeagueDivisions({
  league,
  divisionId,
}: {
  league: League;
  divisionId?: string;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: divisionsKey(league.slug),
    queryFn: () => fetchLeagueDivisions(league.slug),
  });
  const divisions = data ?? [];
  const selected = divisions.find((d) => d.id === divisionId);
  const setDivisions = (next: Division[]) =>
    queryClient.setQueryData(divisionsKey(league.slug), next);

  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const division = await createDivision(league.slug, {
        name: newName.trim(),
      });
      setDivisions([...divisions, division]);
      setNewName("");
      navigate(`/admin/leagues/${league.slug}/${division.id}`);
    } catch (err) {
      toast.error("Couldn't add the division", apiError(err, "Try again."));
    } finally {
      setCreating(false);
    }
  };

  const move = async (index: number, by: -1 | 1) => {
    const next = [...divisions];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setDivisions(next);
    try {
      setDivisions(
        await orderDivisions(
          league.slug,
          next.map((d) => d.id),
        ),
      );
    } catch (err) {
      toast.error(
        "Couldn't reorder the divisions",
        apiError(err, "Try again."),
      );
      refetch();
    }
  };

  if (error) {
    return (
      <LoadError
        message={apiError(error, "Couldn't load the divisions.")}
        onRetry={refetch}
      />
    );
  }
  if (isLoading) return <Loading />;

  return (
    <div className="space-y-4">
      <Panel
        title={
          <span className="flex items-center gap-2">
            <LeagueLogo league={league} /> {league.title}
          </span>
        }
        description={`${plural(divisions.length, "division")}, shown on the league page in this order.`}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link to={`/leagues/${league.slug}`} target="_blank">
              View page <ExternalLink />
            </Link>
          </Button>
        }
      >
        {divisions.length > 0 && (
          <ol className="mb-4 divide-y rounded-lg border">
            {divisions.map((division, index) => (
              <li
                key={division.id}
                className={cn(
                  "flex items-center gap-1 py-1 pr-1 pl-3",
                  division.id === divisionId && "bg-muted",
                )}
              >
                <Link
                  to={`/admin/leagues/${league.slug}/${division.id}`}
                  className="min-w-0 flex-1 py-1"
                >
                  <div className="truncate font-medium">{division.name}</div>
                  <div className="text-muted-foreground truncate text-xs">
                    {division.competitions.length || division.events.length
                      ? [...division.competitions, ...division.events]
                          .map((c) => c.name)
                          .join(", ")
                      : "No competitions yet"}
                  </div>
                </Link>
                <Button
                  variant="ghost"
                  size="icon"
                  title="Move up"
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  title="Move down"
                  disabled={index === divisions.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown />
                </Button>
                <Button variant="ghost" size="icon" title="Open" asChild>
                  <Link to={`/admin/leagues/${league.slug}/${division.id}`}>
                    <ChevronRight />
                  </Link>
                </Button>
              </li>
            ))}
          </ol>
        )}
        <form onSubmit={create} className="flex gap-2">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New division, e.g. D1"
            className="max-w-64"
          />
          <Button
            type="submit"
            variant="outline"
            disabled={creating || !newName.trim()}
          >
            {creating ? <Spinner /> : <Plus />} Add division
          </Button>
        </form>
      </Panel>

      {selected ? (
        <DivisionEditor
          key={selected.id}
          league={league}
          division={selected}
          onSaved={(saved) =>
            setDivisions(divisions.map((d) => (d.id === saved.id ? saved : d)))
          }
          onDeleted={() => {
            setDivisions(divisions.filter((d) => d.id !== selected.id));
            navigate(`/admin/leagues/${league.slug}`);
          }}
        />
      ) : (
        divisionId && <Empty title="No such division" />
      )}
    </div>
  );
}

function DivisionEditor({
  league,
  division,
  onSaved,
  onDeleted,
}: {
  league: League;
  division: Division;
  onSaved: (division: Division) => void;
  onDeleted: () => void;
}) {
  const refresh = useRefresh();
  const toast = useToast();
  const confirm = useConfirm();
  const competitionsQuery = useAdminCompetitions();
  const byId = useMemo(
    () => new Map((competitionsQuery.data ?? []).map((c) => [c.id, c])),
    [competitionsQuery.data],
  );
  const eventsQuery = useAdminEvents();
  // Until both lists load, names and seasons come from the division itself
  const listsLoaded = !!competitionsQuery.data && !!eventsQuery.data;
  const listsError = competitionsQuery.error ?? eventsQuery.error;
  const eventsById = useMemo(
    () => new Map((eventsQuery.data ?? []).map((e) => [e.id, e])),
    [eventsQuery.data],
  );

  const saved = useMemo(
    () => ({
      name: division.name,
      spots: division.playoff_spots?.toString() ?? "",
      competitionIds: division.competitions.map((c) => c.id),
      eventIds: division.events.map((e) => e.id),
    }),
    [division],
  );
  const { value, setValue, field, dirty, discard } = useDraft(
    `division:${division.id}`,
    saved,
  );
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState("");
  const [addingEvent, setAddingEvent] = useState("");
  const eventIds = value.eventIds;

  const spots = value.spots.trim() === "" ? null : Number(value.spots);
  const spotsValid =
    spots === null || (Number.isInteger(spots) && spots >= 1 && spots <= 100);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.name.trim() || !spotsValid) return;
    setSaving(true);
    try {
      const updated = await updateDivision(division.id, {
        name: value.name.trim(),
        playoff_spots: spots,
        competition_ids: value.competitionIds,
        event_ids: eventIds,
      });
      onSaved(updated);
      discard();
      await refresh();
      toast.success(`Saved ${updated.name}`);
    } catch (err) {
      toast.error("Couldn't save the division", apiError(err, "Try again."));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: `Delete ${division.name}?`,
      description:
        "Also deletes its groups and playoff brackets in every season. Its competitions, events and their matches are kept.",
      confirmLabel: "Delete division",
      destructive: true,
      requireText: division.name,
    });
    if (!ok) return;
    try {
      await deleteDivision(division.id);
      discard();
      onDeleted();
      await refresh();
      toast.success(`Deleted ${division.name}`);
    } catch (err) {
      toast.error("Couldn't delete the division", apiError(err, "Try again."));
    }
  };

  // The season lives in the URL; default to the division's newest
  const [params, setParams] = useSearchParams();
  const seasonParam = params.get("season");
  const seasonId = division.seasons.some((s) => s.id === seasonParam)
    ? seasonParam!
    : division.seasons[0]?.id;

  return (
    <>
      <form onSubmit={save}>
        <Panel
          title={division.name}
          description={`Part of ${league.title}. Its groups and brackets use the teams and matches of these competitions and events.`}
          actions={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-red-400 hover:text-red-300"
              onClick={remove}
            >
              <Trash2 /> Delete
            </Button>
          }
        >
          <div className="grid gap-4 @xl:grid-cols-[minmax(0,1fr)_140px]">
            <Field label="Name" htmlFor="division-name">
              <Input
                id="division-name"
                value={value.name}
                onChange={(e) => field("name")(e.target.value)}
                aria-invalid={!value.name.trim()}
              />
            </Field>
            <Field
              label="Playoff spots"
              htmlFor="division-spots"
              hint={spotsValid ? "Per group; blank for none." : "1 to 100."}
            >
              <Input
                id="division-spots"
                type="number"
                min={1}
                max={100}
                step={1}
                value={value.spots}
                onChange={(e) => field("spots")(e.target.value)}
                placeholder="None"
                aria-invalid={!spotsValid}
              />
            </Field>
          </div>

          {listsError && (
            <div className="mt-4">
              <LoadError
                message={apiError(
                  listsError,
                  "Couldn't load the competitions and events to choose from.",
                )}
                onRetry={() => {
                  competitionsQuery.refetch();
                  eventsQuery.refetch();
                }}
              />
            </div>
          )}
          <div className="text-muted-foreground mt-4 mb-1.5 text-xs">
            Competitions
          </div>
          {value.competitionIds.length === 0 ? (
            <p className="text-muted-foreground mb-2 text-sm">
              None yet. A division needs at least one to have teams and matches.
            </p>
          ) : (
            <ul className="mb-2 divide-y rounded-lg border">
              {value.competitionIds.map((id) => {
                const competition =
                  byId.get(id) ??
                  division.competitions.find((c) => c.id === id);
                const seasons = byId.get(id)?.seasons ?? [];
                return (
                  <li key={id} className="flex items-center gap-2 px-3 py-1.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">
                        {competition?.name ??
                          (listsLoaded ? "Deleted competition" : "Loading…")}
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        {seasons.length
                          ? seasons.map((s) => <Pill key={s.id}>{s.name}</Pill>)
                          : listsLoaded && <Pill>No season</Pill>}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      title="Remove from division"
                      className="text-red-400 hover:text-red-300"
                      onClick={() =>
                        field("competitionIds")(
                          value.competitionIds.filter((other) => other !== id),
                        )
                      }
                    >
                      <X />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          <CompetitionSelect
            value={adding}
            onChange={(id) => {
              if (id && !value.competitionIds.includes(id)) {
                setValue({
                  ...value,
                  competitionIds: [...value.competitionIds, id],
                });
              }
              setAdding("");
            }}
            placeholder="Add a competition"
            allowNone={false}
            exclude={value.competitionIds}
          />

          <div className="text-muted-foreground mt-4 mb-1.5 text-xs">
            Events
          </div>
          {eventIds.length === 0 ? (
            <p className="text-muted-foreground mb-2 text-sm">
              None. Add an event (e.g. a LAN or invitational) to cover its
              matches and list it on the league page.
            </p>
          ) : (
            <ul className="mb-2 divide-y rounded-lg border">
              {eventIds.map((id) => {
                const event =
                  eventsById.get(id) ??
                  division.events.find((e) => e.id === id);
                return (
                  <li key={id} className="flex items-center gap-2 px-3 py-1.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">
                        {event?.name ??
                          (listsLoaded ? "Deleted event" : "Loading…")}
                      </div>
                      {event && (
                        <div className="text-muted-foreground text-xs">
                          {formatDate(event.start_date)}
                        </div>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      title="Remove from division"
                      className="text-red-400 hover:text-red-300"
                      onClick={() =>
                        setValue({
                          ...value,
                          eventIds: eventIds.filter((other) => other !== id),
                        })
                      }
                    >
                      <X />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          <EventSelect
            value={addingEvent}
            onChange={(id) => {
              if (id && !eventIds.includes(id)) {
                setValue({ ...value, eventIds: [...eventIds, id] });
              }
              setAddingEvent("");
            }}
            placeholder="Add an event"
            exclude={eventIds}
          />
          {(dirty || saving) && (
            <SaveBar
              dirty={dirty}
              saving={saving}
              onDiscard={discard}
              canSave={!!value.name.trim() && spotsValid}
            />
          )}
        </Panel>
      </form>

      {division.seasons.length === 0 || !seasonId ? (
        <Panel>
          <Empty title="No season yet">
            Groups and playoffs are set up per season. Add a competition or
            event with matches or teams, and save.
          </Empty>
        </Panel>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <Label htmlFor="division-season" className="text-xl font-normal">
              Season
            </Label>
            <Select
              value={seasonId}
              onValueChange={(id) =>
                setParams({ season: id }, { replace: true })
              }
            >
              <SelectTrigger id="division-season" className="w-56">
                <SelectValue placeholder="Select a season" />
              </SelectTrigger>
              <SelectContent>
                {division.seasons.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DivisionSeasonEditor
            key={seasonId}
            scope={{ division_id: division.id, season_id: seasonId }}
          />
        </div>
      )}
    </>
  );
}
