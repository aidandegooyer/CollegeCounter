import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import imageCompression from "browser-image-compression";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  ExternalLink,
  Flag,
  ImageUp,
  Plus,
  Trash2,
  X,
} from "lucide-react";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/shadcn-io/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  createDivision,
  createLeague,
  deleteDivision,
  deleteLeague,
  fetchAdminLeagues,
  fetchLeagueDivisions,
  orderDivisions,
  orderLeagues,
  updateDivision,
  updateLeague,
  type AdminLeague,
  type Division,
} from "@/services/api";
import {
  pictureUploadError,
  uploadLeaguePicture,
} from "@/services/api-team-player-edit";
import { LeagueLogo } from "@/components/LeagueLogo";
import { builtInLeagueLogo } from "@/lib/leagueLogos";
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

const leaguesKey = ["admin", "leagues"] as const;
const divisionsKey = (league: string) =>
  ["admin", "divisions", league] as const;

// Put a change the server confirmed into the cached list right away, so the
// page is right even if the refetch that follows fails
function useEditCachedLeagues() {
  const queryClient = useQueryClient();
  return (edit: (leagues: AdminLeague[]) => AdminLeague[]) =>
    queryClient.setQueryData<AdminLeague[]>(leaguesKey, (leagues) =>
      leagues ? edit(leagues) : leagues,
    );
}

// After a league changes: the admin list, and the navbar and league pages
function useRefreshLeagues() {
  const queryClient = useQueryClient();
  const refresh = useRefresh();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: leaguesKey }),
      refresh(),
    ]);
}

// The leagues in the navbar's Leagues menu, each with a page
// (/leagues/<slug>) showing its divisions. A division takes its teams and
// matches from one or more competitions (and any events), and has groups and
// playoff brackets each season.
export default function LeaguesPage() {
  const { league: slug, divisionId } = useParams();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: leaguesKey,
    queryFn: fetchAdminLeagues,
  });
  const leagues = data ?? [];
  const selected = leagues.find((league) => league.slug === slug);

  return (
    <>
      <PageHeader title="Leagues" actions={<NewLeagueButton />} />
      <MasterDetail
        showDetail={!!slug}
        backTo="/admin/leagues"
        list={
          <ListPanel
            header={
              <p className="text-muted-foreground px-1 text-xs">
                Pick a league to edit it and set up its divisions.
              </p>
            }
          >
            {error ? (
              <div className="p-2">
                <LoadError
                  message={apiError(error, "Couldn't load the leagues.")}
                  onRetry={refetch}
                />
              </div>
            ) : isLoading ? (
              <Loading />
            ) : leagues.length === 0 ? (
              <Empty title="No leagues yet">Add one with New league.</Empty>
            ) : (
              leagues.map((league) => (
                <ListRow
                  key={league.slug}
                  to={`/admin/leagues/${league.slug}`}
                  active={league.slug === slug}
                >
                  <div className="flex items-center gap-2 py-1">
                    <LeagueLogo league={league} className="size-7" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {league.title}
                    </span>
                    {/* The public site only lists leagues with a division */}
                    {league.division_count === 0 ? (
                      <span title="Not on the site until it has a division">
                        <Pill>Hidden</Pill>
                      </span>
                    ) : (
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {plural(league.division_count, "division")}
                      </span>
                    )}
                  </div>
                </ListRow>
              ))
            )}
          </ListPanel>
        }
        detail={
          selected ? (
            <div key={selected.slug} className="space-y-4">
              <LeagueDetails league={selected} leagues={leagues} />
              <LeagueDivisions league={selected} divisionId={divisionId} />
            </div>
          ) : slug && data ? (
            <Empty title="No such league" />
          ) : slug ? (
            !error && <Loading />
          ) : (
            <Empty icon={<Flag />} title="Choose a league">
              Its details and divisions show here.
            </Empty>
          )
        }
      />
    </>
  );
}

// A slug from a title, e.g. "Longhorn League" -> "longhorn-league"
const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/, "");

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function NewLeagueButton() {
  const navigate = useNavigate();
  const toast = useToast();
  const refreshLeagues = useRefreshLeagues();
  const editCached = useEditCachedLeagues();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  // Follows the title until edited
  const [slugEdited, setSlugEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const slugValid = SLUG_PATTERN.test(slug);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !slugValid) return;
    setSaving(true);
    try {
      const league = await createLeague({ slug, title: title.trim() });
      editCached((leagues) => [...leagues, league]);
      await refreshLeagues();
      setOpen(false);
      navigate(`/admin/leagues/${league.slug}`);
      toast.success(`Added ${league.title}`);
    } catch (err) {
      toast.error("Couldn't add the league", apiError(err, "Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button
        onClick={() => {
          setTitle("");
          setSlug("");
          setSlugEdited(false);
          setOpen(true);
        }}
      >
        <Plus /> New league
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <form onSubmit={create} className="space-y-4">
            <DialogHeader>
              <DialogTitle>New league</DialogTitle>
              <DialogDescription>
                It's added to the end of the navbar's Leagues menu. Add its logo
                and other details next.
              </DialogDescription>
            </DialogHeader>
            <Field
              label="Title"
              htmlFor="new-league-title"
              hint='Short, e.g. "NECC".'
            >
              <Input
                id="new-league-title"
                autoFocus
                maxLength={50}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (!slugEdited) setSlug(slugify(e.target.value));
                }}
              />
            </Field>
            <Field
              label="Address"
              htmlFor="new-league-slug"
              hint={
                slug && !slugValid
                  ? "Lowercase letters, digits and single hyphens."
                  : `Its page is /leagues/${slug || "…"}. This can't be changed later.`
              }
            >
              <Input
                id="new-league-slug"
                maxLength={50}
                value={slug}
                onChange={(e) => {
                  setSlug(e.target.value.toLowerCase());
                  setSlugEdited(true);
                }}
                aria-invalid={!!slug && !slugValid}
              />
            </Field>
            <DialogFooter>
              <Button
                type="submit"
                disabled={saving || !title.trim() || !slugValid}
              >
                {saving && <Spinner />} Add league
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

// A league's own details: what the navbar and its page show
function LeagueDetails({
  league,
  leagues,
}: {
  league: AdminLeague;
  leagues: AdminLeague[];
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const refreshLeagues = useRefreshLeagues();
  const editCached = useEditCachedLeagues();
  const replaceCached = (updated: AdminLeague) =>
    editCached((leagues) =>
      leagues.map((l) => (l.slug === updated.slug ? updated : l)),
    );

  const saved = useMemo(
    () => ({
      title: league.title,
      fullName: league.full_name,
      abbreviation: league.abbreviation,
      description: league.description,
      picture: league.picture ?? "",
      logoOnLight: league.logo_on_light,
    }),
    [league],
  );
  const { value, field, dirty, discard } = useDraft(
    `league:${league.slug}`,
    saved,
  );
  const [busy, setBusy] = useState<"save" | "picture" | "move" | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.title.trim()) return;
    setBusy("save");
    try {
      const updated = await updateLeague(league.slug, {
        title: value.title.trim(),
        full_name: value.fullName.trim(),
        abbreviation: value.abbreviation.trim(),
        description: value.description.trim(),
        picture: value.picture.trim() || null,
        logo_on_light: value.logoOnLight,
      });
      replaceCached(updated);
      discard();
      await refreshLeagues();
      toast.success(`Saved ${updated.title}`);
    } catch (err) {
      toast.error("Couldn't save the league", apiError(err, "Try again."));
    } finally {
      setBusy(null);
    }
  };

  // Uploads right away (the backend saves it on the league)
  const uploadPicture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setBusy("picture");
    try {
      const compressed = await imageCompression(file, {
        maxSizeMB: 0.5,
        maxWidthOrHeight: 512,
        useWebWorker: true,
        preserveExif: false,
      });
      const { picture_url } = await uploadLeaguePicture(
        league.slug,
        new File([compressed], file.name, { type: compressed.type }),
      );
      replaceCached({ ...league, picture: picture_url });
      // The server saved it, so the form follows it; only an open draft
      // needs the new URL put in
      if (dirty) field("picture")(picture_url);
      await refreshLeagues();
      toast.success("Logo uploaded");
    } catch (err) {
      toast.error("Upload failed", pictureUploadError(err));
    } finally {
      setBusy(null);
      input.value = "";
    }
  };

  const index = leagues.findIndex((l) => l.slug === league.slug);
  // One move at a time, so each starts from the order the last one saved
  const move = async (by: -1 | 1) => {
    const next = leagues.map((l) => l.slug);
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setBusy("move");
    try {
      queryClient.setQueryData(leaguesKey, await orderLeagues(next));
    } catch (err) {
      toast.error("Couldn't reorder the leagues", apiError(err, "Try again."));
    } finally {
      // Also picks up leagues added or deleted elsewhere, which make a
      // reorder fail until the list is current
      await refreshLeagues();
      setBusy(null);
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: `Delete ${league.title}?`,
      description: `Removes its page and navbar link, and deletes its ${plural(league.division_count, "division")} with their groups and playoff brackets in every season. Competitions, events and matches are kept.`,
      confirmLabel: "Delete league",
      destructive: true,
      requireText: league.title,
    });
    if (!ok) return;
    try {
      await deleteLeague(league.slug);
      discard();
      editCached((leagues) => leagues.filter((l) => l.slug !== league.slug));
      navigate("/admin/leagues");
      toast.success(`Deleted ${league.title}`);
    } catch (err) {
      toast.error("Couldn't delete the league", apiError(err, "Try again."));
    } finally {
      // Even on failure: it may have been deleted elsewhere already
      await refreshLeagues();
    }
  };

  const preview = {
    ...league,
    picture: value.picture.trim() || null,
    logo_on_light: value.logoOnLight,
    abbreviation: value.abbreviation,
    title: value.title,
  };

  return (
    <form onSubmit={save}>
      <Panel
        title={
          <span className="flex items-center gap-2">
            <LeagueLogo league={preview} className="size-7" />
            {league.title}
          </span>
        }
        description={`/leagues/${league.slug} · ${index + 1} of ${leagues.length} in the navbar's Leagues menu`}
        actions={
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              title="Earlier in the menu"
              disabled={index <= 0 || busy === "move"}
              onClick={() => move(-1)}
            >
              <ArrowUp />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              title="Later in the menu"
              disabled={index === leagues.length - 1 || busy === "move"}
              onClick={() => move(1)}
            >
              <ArrowDown />
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to={`/leagues/${league.slug}`} target="_blank">
                View page <ExternalLink />
              </Link>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-red-400 hover:text-red-300"
              onClick={remove}
            >
              <Trash2 /> Delete
            </Button>
          </>
        }
      >
        <div className="grid gap-4 @xl:grid-cols-[minmax(0,1fr)_140px]">
          <Field
            label="Title"
            htmlFor="league-title"
            hint="In the navbar and as its page's heading."
          >
            <Input
              id="league-title"
              maxLength={50}
              value={value.title}
              onChange={(e) => field("title")(e.target.value)}
              aria-invalid={!value.title.trim()}
            />
          </Field>
          <Field
            label="Abbreviation"
            htmlFor="league-abbreviation"
            hint="Shown in the navbar and admin when there's no logo; blank uses the title."
          >
            <Input
              id="league-abbreviation"
              maxLength={10}
              value={value.abbreviation}
              onChange={(e) => field("abbreviation")(e.target.value)}
            />
          </Field>
        </div>
        <div className="mt-4 space-y-4">
          <Field
            label="Full name"
            htmlFor="league-full-name"
            hint="Under the title on its page, if different."
          >
            <Input
              id="league-full-name"
              maxLength={100}
              value={value.fullName}
              onChange={(e) => field("fullName")(e.target.value)}
            />
          </Field>
          <Field
            label="Description"
            htmlFor="league-description"
            hint="Under the heading on its page."
          >
            <Textarea
              id="league-description"
              rows={2}
              maxLength={2000}
              value={value.description}
              onChange={(e) => field("description")(e.target.value)}
            />
          </Field>
          <Field
            label="Logo"
            hint={
              builtInLeagueLogo(league.slug)
                ? "Blank uses the site's built-in logo for this league."
                : "Blank shows the abbreviation instead."
            }
          >
            <div className="flex items-center gap-3">
              <LeagueLogo league={preview} className="size-12 rounded-lg" />
              <Input
                type="url"
                value={value.picture}
                onChange={(e) => field("picture")(e.target.value)}
                placeholder="https://..."
              />
              <Button type="button" variant="outline" asChild>
                <label className="cursor-pointer">
                  {busy === "picture" ? <Spinner /> : <ImageUp />} Upload
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={uploadPicture}
                  />
                </label>
              </Button>
            </div>
          </Field>
          <label className="hover:bg-muted/40 flex cursor-pointer items-start gap-3 rounded-lg border p-2.5">
            <Switch
              checked={value.logoOnLight}
              onCheckedChange={field("logoOnLight")}
              className="mt-0.5"
            />
            <span>
              <span className="block text-sm font-medium">Dark logo</span>
              <span className="text-muted-foreground block text-xs">
                Shows it on a light backdrop so it's visible on the dark theme.
              </span>
            </span>
          </label>
        </div>
        {(dirty || busy === "save") && (
          <SaveBar
            dirty={dirty}
            saving={busy === "save"}
            onDiscard={discard}
            canSave={!!value.title.trim()}
          />
        )}
      </Panel>
    </form>
  );
}

function LeagueDivisions({
  league,
  divisionId,
}: {
  league: AdminLeague;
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
  const setDivisions = (next: Division[]) => {
    queryClient.setQueryData(divisionsKey(league.slug), next);
    // Its division count in the list of leagues
    if (next.length !== divisions.length) {
      queryClient.invalidateQueries({ queryKey: leaguesKey });
    }
  };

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
        title="Divisions"
        description={`${plural(divisions.length, "division")}, shown on the league page in this order.`}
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
                  title="Earlier on the league page"
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  title="Later on the league page"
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
  league: AdminLeague;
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
              None. Add an event (e.g. a LAN or invitational) to include its
              matches in the division's matches and results.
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
