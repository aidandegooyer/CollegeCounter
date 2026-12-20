import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, X } from "lucide-react";
import { PlayoffBracket, type SlotKey } from "@/components/PlayoffBracket";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/shadcn-io/spinner";
import { cn } from "@/lib/utils";
import {
  createPlayoffBracket,
  deletePlayoffBracket,
  listPlayoffBrackets,
  listPlayoffCandidateMatches,
  setPlayoffSlot,
  updatePlayoffBracket,
  type GroupCandidateTeam,
  type GroupScope,
  type PlayoffBracket as Bracket,
} from "@/services/api";
import { Field, Loading, LoadError, Panel, Segmented } from "./ui";
import { useConfirm, useToast } from "../lib/feedback";
import { apiError, formatDate, plural } from "../lib/format";

const MAX_ROUNDS = 10;
const MAX_SLOTS = 64; // in one round

type SlotType = "match" | "bye" | "empty";

const slotLabel = (bracket: Bracket, slot: SlotKey) =>
  `${bracket.round_names[slot.round - 1]} #${slot.position}`;

// Counting back from the last round (mirrors cc/playoffs.py)
const roundName = (rounds: number, round: number) =>
  ["Final", "Semifinals", "Quarterfinals"][rounds - round] ?? `Round ${round}`;

// A division season's single-elimination playoff brackets, each with its
// own title (e.g. "Upper Bracket", "Lower Bracket"). Mount with a key per
// division season so its state starts fresh.
export function PlayoffsEditor({
  scope,
  teams,
}: {
  scope: GroupScope;
  // Teams that can get a bye: the division season's teams
  teams: GroupCandidateTeam[];
}) {
  const queryClient = useQueryClient();
  const bracketsKey = [
    "admin",
    "playoffs",
    scope.division_id,
    scope.season_id,
  ] as const;
  const {
    data: brackets = [],
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: bracketsKey,
    queryFn: () => listPlayoffBrackets(scope),
  });
  // Every bracket change goes through here; the league page shows brackets
  // too, so its cached copy is refetched
  const setBrackets = (update: (current: Bracket[]) => Bracket[]) => {
    queryClient.setQueryData<Bracket[]>(bracketsKey, (current = []) =>
      update(current),
    );
    queryClient.invalidateQueries({ queryKey: ["public"] });
  };

  if (error) {
    return (
      <LoadError
        message={apiError(error, "Couldn't load the brackets.")}
        onRetry={refetch}
      />
    );
  }
  if (isLoading) return <Loading />;

  return (
    <div className="space-y-4">
      {brackets.map((bracket) => (
        <BracketPanel
          key={bracket.id}
          scope={scope}
          bracket={bracket}
          teams={teams}
          onSaved={(saved) =>
            setBrackets((current) =>
              current.map((b) => (b.id === saved.id ? saved : b)),
            )
          }
          onDeleted={() =>
            setBrackets((current) => current.filter((b) => b.id !== bracket.id))
          }
        />
      ))}
      <NewBracket
        scope={scope}
        first={brackets.length === 0}
        onCreated={(created) => setBrackets((current) => [...current, created])}
      />
    </div>
  );
}

// The round editor's draft: match counts as typed, first round to last
type RoundsDraft = string[];

const toDraft = (sizes: number[]): RoundsDraft => sizes.map(String);

function roundsError(draft: RoundsDraft) {
  if (!draft.length) return "Add at least one round";
  const ok = draft.every((value) => {
    const n = Number(value);
    return value !== "" && Number.isInteger(n) && n >= 1 && n <= MAX_SLOTS;
  });
  return ok ? null : `Each round needs 1 to ${MAX_SLOTS} matches`;
}

// One row per round: its name and how many match slots it has. Rounds line
// up from the final (as the backend saves them), so adding a round adds a
// new first round. For a bracket with filled slots, only the first round can
// be removed, so no slot ends up in a different round than intended.
function RoundsEditor({
  id,
  value,
  onChange,
  firstRemovableOnly = false,
}: {
  id: string;
  value: RoundsDraft;
  onChange: (next: RoundsDraft) => void;
  firstRemovableOnly?: boolean;
}) {
  const error = roundsError(value);
  const set = (index: number, count: string) =>
    onChange(value.map((v, i) => (i === index ? count : v)));
  const addRound = () =>
    // A new first round with twice the matches of the current one
    onChange([
      String(Math.min(MAX_SLOTS, Math.max(1, Number(value[0]) || 1) * 2)),
      ...value,
    ]);
  const removeRound = (index: number) =>
    onChange(value.filter((_, i) => i !== index));

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label className="text-sm">Rounds</Label>
        <span className="text-muted-foreground text-xs">
          {error ?? `${plural(value.length, "round")}`}
        </span>
      </div>
      <ul className="space-y-1.5">
        {value.map((count, index) => (
          <li key={index} className="flex items-center gap-2">
            <span className="text-muted-foreground w-28 shrink-0 text-sm">
              {roundName(value.length, index + 1)}
            </span>
            <Input
              id={index === 0 ? id : undefined}
              aria-label={`Matches in ${roundName(value.length, index + 1)}`}
              type="number"
              min={1}
              max={MAX_SLOTS}
              step={1}
              value={count}
              onChange={(e) => set(index, e.target.value)}
              className="h-8 w-20"
              aria-invalid={
                !(Number.isInteger(Number(count)) && Number(count) >= 1)
              }
            />
            <span className="text-muted-foreground text-sm">
              {Number(count) === 1 ? "match" : "matches"}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="ml-auto size-8"
              title={
                firstRemovableOnly && index > 0
                  ? "With slots filled, only the first round can be removed"
                  : "Remove round"
              }
              disabled={value.length <= 1 || (firstRemovableOnly && index > 0)}
              onClick={() => removeRound(index)}
            >
              <X />
            </Button>
          </li>
        ))}
      </ul>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={value.length >= MAX_ROUNDS}
        onClick={addRound}
      >
        <Plus /> Add round
      </Button>
    </div>
  );
}

function NewBracket({
  scope,
  first,
  onCreated,
}: {
  scope: GroupScope;
  first: boolean;
  onCreated: (bracket: Bracket) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(first ? "Playoffs" : "");
  const [rounds, setRounds] = useState<RoundsDraft>(["4", "2", "1"]);
  const [saving, setSaving] = useState(false);
  const shapeError = roundsError(rounds);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || shapeError) return;
    setSaving(true);
    try {
      const bracket = await createPlayoffBracket({
        ...scope,
        name: name.trim(),
        round_sizes: rounds.map(Number),
      });
      onCreated(bracket);
      setName("");
      toast.success(`Created ${bracket.name}`);
    } catch (err) {
      toast.error("Couldn't create the bracket", apiError(err, "Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={create}>
      <Panel
        title={first ? "Playoffs" : "Add a bracket"}
        description={
          first
            ? "No brackets yet. Name one and set its rounds: how many match slots each round has, first to last."
            : 'Another bracket for this season, e.g. "Lower Bracket".'
        }
      >
        <div className="max-w-md space-y-4">
          <Field label="Title" htmlFor="new-bracket-name">
            <Input
              id="new-bracket-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Upper Bracket"
            />
          </Field>
          <RoundsEditor
            id="new-bracket-rounds"
            value={rounds}
            onChange={setRounds}
          />
          <Button
            type="submit"
            variant={first ? "default" : "outline"}
            disabled={saving || !name.trim() || !!shapeError}
          >
            {saving ? <Spinner /> : <Plus />} Create bracket
          </Button>
        </div>
      </Panel>
    </form>
  );
}

function BracketPanel({
  scope,
  bracket,
  teams,
  onSaved,
  onDeleted,
}: {
  scope: GroupScope;
  bracket: Bracket;
  teams: GroupCandidateTeam[];
  onSaved: (bracket: Bracket) => void;
  onDeleted: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState(bracket.name);
  const [rounds, setRounds] = useState<RoundsDraft>(
    toDraft(bracket.round_sizes),
  );
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<SlotKey | null>(null);

  const shapeError = roundsError(rounds);
  const sizes = rounds.map(Number);
  const changed =
    name.trim() !== bracket.name || sizes.join() !== bracket.round_sizes.join();

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || shapeError) return;
    // Rounds line up from the final, as the backend saves them
    const shift = sizes.length - bracket.round_sizes.length;
    const lost = bracket.slots.filter((s) => {
      const round = s.round + shift;
      return round < 1 || round > sizes.length || s.position > sizes[round - 1];
    }).length;
    if (
      lost > 0 &&
      !(await confirm({
        title: `Reshape ${bracket.name}?`,
        description: `This removes ${plural(lost, "filled slot")} that no longer fit.`,
        confirmLabel: "Reshape",
        destructive: true,
      }))
    ) {
      return;
    }
    setSaving(true);
    try {
      const saved = await updatePlayoffBracket(bracket.id, {
        name: name.trim(),
        round_sizes: sizes,
      });
      onSaved(saved.bracket);
      setName(saved.bracket.name);
      setRounds(toDraft(saved.bracket.round_sizes));
      setSelected(null);
      toast.success(`Saved ${saved.bracket.name}`);
    } catch (err) {
      toast.error("Couldn't save the bracket", apiError(err, "Try again."));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: `Delete ${bracket.name}?`,
      description: "The matches themselves are kept.",
      confirmLabel: "Delete bracket",
      destructive: true,
    });
    if (!ok) return;
    try {
      await deletePlayoffBracket(bracket.id);
      onDeleted();
      toast.success(`Deleted ${bracket.name}`);
    } catch (err) {
      toast.error("Couldn't delete the bracket", apiError(err, "Try again."));
    }
  };

  const totalSlots = bracket.round_sizes.reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-4">
      <Panel
        title={bracket.name}
        description={`${plural(bracket.rounds, "round")} · ${bracket.slots.length} of ${plural(totalSlots, "slot")} filled. Click a slot to fill it.`}
        actions={
          <Button
            variant="ghost"
            size="sm"
            className="text-red-400 hover:text-red-300"
            onClick={remove}
          >
            <Trash2 /> Delete
          </Button>
        }
      >
        <form onSubmit={save} className="mb-6 max-w-md space-y-4">
          <Field label="Title" htmlFor={`bracket-name-${bracket.id}`}>
            <Input
              id={`bracket-name-${bracket.id}`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={!name.trim()}
            />
          </Field>
          <RoundsEditor
            id={`bracket-rounds-${bracket.id}`}
            value={rounds}
            onChange={setRounds}
            firstRemovableOnly={bracket.slots.length > 0}
          />
          <Button
            type="submit"
            variant="outline"
            disabled={saving || !changed || !name.trim() || !!shapeError}
          >
            {saving && <Spinner />} Save
          </Button>
        </form>
        <div className="overflow-x-auto">
          <PlayoffBracket
            bracket={bracket}
            onSlotClick={setSelected}
            selected={selected}
          />
        </div>
      </Panel>

      {selected && (
        <SlotEditor
          key={`${selected.round}-${selected.position}`}
          scope={scope}
          bracket={bracket}
          slot={selected}
          teams={teams}
          onSelect={setSelected}
          onSaved={onSaved}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}

function SlotEditor({
  scope,
  bracket,
  slot: selected,
  teams,
  onSelect,
  onSaved,
  onClose,
}: {
  scope: GroupScope;
  bracket: Bracket;
  slot: SlotKey;
  teams: GroupCandidateTeam[];
  onSelect: (slot: SlotKey) => void;
  onSaved: (bracket: Bracket) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const current = bracket.slots.find(
    (s) => s.round === selected.round && s.position === selected.position,
  );
  const [slotType, setSlotType] = useState<SlotType>(
    current?.match ? "match" : current?.bye_team ? "bye" : "empty",
  );
  const [matchId, setMatchId] = useState(current?.match?.id ?? "");
  const [byeTeamId, setByeTeamId] = useState(current?.bye_team?.id ?? "");
  const [saving, setSaving] = useState(false);
  const [allCompetitions, setAllCompetitions] = useState(false);
  const [filter, setFilter] = useState("");

  const {
    data: matches = [],
    isLoading: loadingMatches,
    error: matchesError,
    refetch: refetchMatches,
  } = useQuery({
    queryKey: [
      "admin",
      "playoff-matches",
      scope.season_id,
      allCompetitions ? null : scope.division_id,
    ],
    queryFn: () =>
      listPlayoffCandidateMatches(
        allCompetitions ? { season_id: scope.season_id } : scope,
      ),
  });

  // Matches already placed elsewhere in the bracket
  const used = useMemo(() => {
    const map = new Map<string, SlotKey>();
    for (const s of bracket.slots) if (s.match) map.set(s.match.id, s);
    return map;
  }, [bracket]);

  const q = filter.trim().toLowerCase();
  const visible = matches.filter(
    (m) =>
      !q ||
      m.team1.name.toLowerCase().includes(q) ||
      m.team2.name.toLowerCase().includes(q) ||
      (m.competition_name ?? "").toLowerCase().includes(q),
  );

  // The slot's bye team stays pickable even if it's no longer a candidate
  const byeOptions =
    current?.bye_team && !teams.some((t) => t.id === current.bye_team?.id)
      ? [...teams, { id: current.bye_team.id, name: current.bye_team.name }]
      : teams;

  const save = async (type: SlotType) => {
    if (type === "match" && !matchId) {
      toast.error("Pick a match for this slot");
      return;
    }
    if (type === "bye" && !byeTeamId) {
      toast.error("Pick the team that gets the bye");
      return;
    }
    setSaving(true);
    try {
      const updated = await setPlayoffSlot(bracket.id, {
        ...selected,
        ...(type === "match" && { match_id: matchId }),
        ...(type === "bye" && { bye_team_id: byeTeamId }),
      });
      onSaved(updated);
      if (type === "empty") {
        setSlotType("empty");
        setMatchId("");
        setByeTeamId("");
      }
      toast.success(
        `${slotLabel(bracket, selected)} ${type === "empty" ? "cleared" : "saved"}`,
      );
    } catch (err) {
      toast.error("Couldn't save the slot", apiError(err, "Try again."));
    } finally {
      setSaving(false);
    }
  };

  const positions = bracket.round_sizes[selected.round - 1];

  return (
    <Panel
      title={`Edit ${bracket.name}: ${slotLabel(bracket, selected)}`}
      description={
        current?.bye_team
          ? `${current.bye_team.name} has a bye here. Pick a match to replace it.`
          : "Map this slot to a match, give a team a bye, or leave it TBD."
      }
      actions={
        <Button variant="ghost" size="icon" title="Close" onClick={onClose}>
          <X />
        </Button>
      }
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Stage">
          <Select
            value={String(selected.round)}
            onValueChange={(v) => onSelect({ round: Number(v), position: 1 })}
          >
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {bracket.round_names.map((name, i) => (
                <SelectItem key={name} value={String(i + 1)}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Position">
          <Select
            value={String(selected.position)}
            onValueChange={(v) =>
              onSelect({ round: selected.round, position: Number(v) })
            }
          >
            <SelectTrigger className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: positions }, (_, i) => (
                <SelectItem key={i} value={String(i + 1)}>
                  #{i + 1}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Fill with">
          <Segmented
            size="sm"
            value={slotType}
            onChange={setSlotType}
            options={[
              { value: "match", label: "Match" },
              { value: "bye", label: "Bye" },
              { value: "empty", label: "TBD" },
            ]}
          />
        </Field>
      </div>

      {slotType === "match" && (
        <div className="mt-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter by team or competition"
              className="h-8 w-64"
            />
            <div className="flex items-center gap-2">
              <Switch
                id="all-competitions"
                checked={allCompetitions}
                onCheckedChange={setAllCompetitions}
              />
              <Label htmlFor="all-competitions" className="text-sm">
                All competitions this season
              </Label>
            </div>
          </div>
          {loadingMatches ? (
            <Loading />
          ) : matchesError ? (
            <LoadError
              message={apiError(matchesError, "Couldn't load matches.")}
              onRetry={refetchMatches}
            />
          ) : visible.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No matches found.
              {!allCompetitions &&
                ' Matches outside this division\'s competitions show with "All competitions" on.'}
            </p>
          ) : (
            <div className="max-h-80 space-y-1 overflow-y-auto rounded-lg border p-2">
              {visible.map((m) => {
                const usedAt = used.get(m.id);
                const taken =
                  usedAt &&
                  !(
                    usedAt.round === selected.round &&
                    usedAt.position === selected.position
                  );
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={!!taken}
                    onClick={() => setMatchId(m.id)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-lg border-2 px-2 py-1.5 text-left text-sm",
                      matchId === m.id
                        ? "border-primary"
                        : "border-transparent",
                      taken
                        ? "cursor-not-allowed opacity-40"
                        : "hover:bg-muted cursor-pointer",
                    )}
                  >
                    <span className="text-muted-foreground w-20 shrink-0 text-xs">
                      {formatDate(m.date)}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {m.team1.name} vs {m.team2.name}
                      {m.status === "completed" &&
                        ` (${m.score_team1}-${m.score_team2})`}
                    </span>
                    <span className="text-muted-foreground shrink-0 text-xs">
                      {taken
                        ? `In ${slotLabel(bracket, usedAt)}`
                        : m.competition_name}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {slotType === "bye" && (
        <Field label="Team with the bye" className="mt-4">
          <Select value={byeTeamId} onValueChange={setByeTeamId}>
            <SelectTrigger className="w-72">
              <SelectValue placeholder="Select a team" />
            </SelectTrigger>
            <SelectContent>
              {byeOptions.map((team) => (
                <SelectItem key={team.id} value={team.id}>
                  {team.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}

      <div className="mt-4 flex gap-2">
        <Button onClick={() => save(slotType)} disabled={saving}>
          {saving && <Spinner />} Save slot
        </Button>
        {current && (
          <Button
            variant="ghost"
            onClick={() => save("empty")}
            disabled={saving}
          >
            Clear slot
          </Button>
        )}
      </div>
    </Panel>
  );
}
