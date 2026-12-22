import { useState } from "react";
import { Camera, ChevronDown, ListOrdered, Pencil, Trash2 } from "lucide-react";
import Logo from "@/components/Logo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/shadcn-io/spinner";
import { cn } from "@/lib/utils";
import {
  createRankingSnapshot,
  deleteRankingSnapshot,
  updateRankingSnapshot,
  type RankingSnapshot,
  type Season,
} from "@/services/api";
import { usePublicRankingItems } from "@/services/hooks";
import {
  Empty,
  Field,
  Loading,
  LoadError,
  PageHeader,
  Panel,
  Segmented,
} from "../components/ui";
import { SeasonSelect } from "../components/selects";
import { useConfirm, useToast } from "../lib/feedback";
import {
  apiError,
  formatDateTime,
  fromLocalInput,
  plural,
  toLocalInput,
} from "../lib/format";
import { useAdminRankings, useAdminSeasons, useRefresh } from "../lib/queries";

// Ranking snapshots: the weeks on the Rankings page, which rank changes are
// measured from
export default function RankingsPage() {
  const {
    data: snapshots = [],
    isLoading,
    error,
    refetch,
  } = useAdminRankings();
  const [seasonId, setSeasonId] = useState("");
  const shown = seasonId
    ? snapshots.filter((s) => s.season?.id === seasonId)
    : snapshots;

  return (
    <>
      <PageHeader title="Rankings" />
      <div className="space-y-4">
        <TakeSnapshot />
        <Panel
          title="Snapshots"
          description="Each is a week on the Rankings page."
          actions={
            <div className="w-56">
              <SeasonSelect
                value={seasonId}
                onChange={setSeasonId}
                placeholder="All seasons"
              />
            </div>
          }
        >
          {isLoading ? (
            <Loading />
          ) : error ? (
            <LoadError
              message={apiError(error, "Couldn't load the snapshots.")}
              onRetry={refetch}
            />
          ) : shown.length === 0 ? (
            <Empty icon={<ListOrdered />} title="No snapshots yet">
              Take one above.
            </Empty>
          ) : (
            <ul className="divide-y rounded-xl border-2">
              {shown.map((snapshot) => (
                <SnapshotRow key={snapshot.id} snapshot={snapshot} />
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}

const covers = (season: Season, iso: string) => {
  const time = new Date(iso).getTime();
  return (
    new Date(season.start_date).getTime() <= time &&
    time <= new Date(season.end_date).getTime()
  );
};

function TakeSnapshot() {
  const toast = useToast();
  const refresh = useRefresh();
  const { data: seasons = [] } = useAdminSeasons();
  const [when, setWhen] = useState<"now" | "past">("now");
  const [date, setDate] = useState("");
  // Until one is picked: for a past date the season it falls in, else the newest
  const [pickedSeason, setPickedSeason] = useState("");
  const [saving, setSaving] = useState(false);

  const past = when === "past" ? fromLocalInput(date) : null;
  const seasonId =
    pickedSeason ||
    ((past && seasons.find((s) => covers(s, past))) || seasons[0])?.id ||
    "";

  const take = async (e: React.FormEvent) => {
    e.preventDefault();
    if (when === "past" && !past) {
      toast.error("Pick a date first");
      return;
    }
    setSaving(true);
    try {
      const r = await createRankingSnapshot({
        season_id: seasonId || undefined,
        date: past ?? undefined,
      });
      await refresh("rankings");
      const text = `${plural(r.teams_ranked, "team")} ranked in ${r.season_name}.`;
      toast.success(
        "Snapshot taken",
        r.untracked_matches
          ? `${text} Its Elo is approximate: ${plural(r.untracked_matches, "later match", "later matches")} couldn't be undone.`
          : text,
      );
    } catch (err) {
      toast.error("Couldn't take the snapshot", apiError(err, "Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel title="Take a snapshot">
      <form onSubmit={take}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="As of">
            <Segmented
              size="sm"
              className="w-48"
              value={when}
              onChange={setWhen}
              options={[
                { value: "now", label: "Now" },
                { value: "past", label: "Past date" },
              ]}
            />
          </Field>
          {when === "past" && (
            <Field label="Date" htmlFor="snapshot-date">
              <Input
                id="snapshot-date"
                type="datetime-local"
                max={toLocalInput(new Date().toISOString())}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
          )}
          <Field label="Season" className="w-56">
            <SeasonSelect
              value={seasonId}
              onChange={setPickedSeason}
              allowNone={false}
            />
          </Field>
          <Button type="submit" disabled={saving}>
            {saving ? <Spinner /> : <Camera />} Take snapshot
          </Button>
        </div>
        <p className="text-muted-foreground mt-3 text-sm">
          {when === "now"
            ? "Saves the current Elo of the season's teams."
            : "Ranks teams by their Elo as of that date, by undoing every match played after it. Elo that was edited by hand or seeded from players since then can't be undone."}
        </p>
      </form>
    </Panel>
  );
}

function SnapshotRow({ snapshot }: { snapshot: RankingSnapshot }) {
  const confirm = useConfirm();
  const toast = useToast();
  const refresh = useRefresh();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const remove = async () => {
    const ok = await confirm({
      title: `Delete the ${formatDateTime(snapshot.date)} snapshot?`,
      description:
        "That week leaves the Rankings page and teams' ranking history. Team Elo isn't affected. This can't be undone.",
      confirmLabel: "Delete snapshot",
      destructive: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await deleteRankingSnapshot(snapshot.id);
      await refresh("rankings");
      toast.success("Snapshot deleted");
    } catch (err) {
      toast.error("Couldn't delete the snapshot", apiError(err, "Try again."));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <li>
      <div className="flex items-center gap-1 px-2 py-1.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
        >
          <ChevronDown
            className={cn(
              "size-4 shrink-0 transition-transform",
              !open && "-rotate-90",
            )}
          />
          <span className="min-w-0">
            <span className="block text-sm font-medium">
              {formatDateTime(snapshot.date)}
            </span>
            <span className="text-muted-foreground block truncate text-xs">
              {snapshot.season?.name ?? "No season"} ·{" "}
              {plural(snapshot.team_count, "team")}
              {snapshot.leader && ` · #1 ${snapshot.leader.name}`}
            </span>
          </span>
        </button>
        <DateButton snapshot={snapshot} />
        <Button
          variant="ghost"
          size="icon"
          title="Delete"
          className="text-red-400 hover:text-red-300"
          disabled={deleting}
          onClick={remove}
        >
          {deleting ? <Spinner /> : <Trash2 />}
        </Button>
      </div>
      {open && <SnapshotTeams id={snapshot.id} />}
    </li>
  );
}

function SnapshotTeams({ id }: { id: string }) {
  const { data, isLoading, error, refetch } = usePublicRankingItems({
    ranking_id: id,
    page: 1,
    page_size: 25,
    sort: "rank",
    order: "asc",
  });
  if (isLoading) return <Loading />;
  if (error)
    return (
      <LoadError
        message={apiError(error, "Couldn't load its teams.")}
        onRetry={refetch}
      />
    );
  return (
    <div className="border-t px-4 py-2">
      <div className="text-muted-foreground mb-1 text-xs">Top 25</div>
      <ol className="gap-x-6 @2xl:columns-2">
        {(data?.results ?? []).map((item) => (
          <li key={item.id} className="flex items-center gap-2 py-0.5 text-sm">
            <span className="text-muted-foreground w-6 shrink-0 text-right font-mono">
              {item.rank}
            </span>
            <Logo
              type="team"
              src={item.team.picture}
              alt=""
              className="size-5 shrink-0 rounded-sm"
            />
            <span className="min-w-0 flex-1 truncate">{item.team.name}</span>
            <span className="font-mono">{item.elo}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function DateButton({ snapshot }: { snapshot: RankingSnapshot }) {
  const toast = useToast();
  const refresh = useRefresh();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const iso = fromLocalInput(date);
    if (!iso) return;
    setSaving(true);
    try {
      await updateRankingSnapshot(snapshot.id, { date: iso });
      await refresh("rankings");
      setOpen(false);
      toast.success(`Moved to ${formatDateTime(iso)}`);
    } catch (err) {
      toast.error("Couldn't change the date", apiError(err, "Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        title="Change date"
        onClick={() => {
          setDate(toLocalInput(snapshot.date));
          setOpen(true);
        }}
      >
        <Pencil />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <form onSubmit={save} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Change the snapshot's date</DialogTitle>
              <DialogDescription>
                Its ranks and Elo stay the same. For the rankings as they were
                on another date, take a snapshot for that date instead.
              </DialogDescription>
            </DialogHeader>
            <Input
              type="datetime-local"
              aria-label="Date"
              required
              max={toLocalInput(new Date().toISOString())}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
            <DialogFooter>
              <Button type="submit" disabled={saving || !date}>
                {saving && <Spinner />} Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
