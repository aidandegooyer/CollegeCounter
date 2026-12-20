import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import Logo from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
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
  createGroup,
  deleteGroup,
  listGroupCandidateTeams,
  listGroups,
  updateGroup,
  type Group,
  type GroupCandidateTeam,
  type GroupScope,
  type GroupTiebreaker,
} from "@/services/api";
import { Field, Loading, LoadError, Panel, Pill, Segmented } from "./ui";
import { PlayoffsEditor } from "./PlayoffsEditor";
import { useConfirm, useToast } from "../lib/feedback";
import { apiError, plural } from "../lib/format";

const TIEBREAKERS: { value: GroupTiebreaker; label: string }[] = [
  { value: "overall_record", label: "Overall record" },
  { value: "necc", label: "NECC tiebreaker" },
];

const groupKeys = (scope: GroupScope) => ({
  groups: ["admin", "groups", scope.division_id, scope.season_id] as const,
  candidates: [
    "admin",
    "group-candidates",
    scope.division_id,
    scope.season_id,
  ] as const,
});

// A division season's groups, or its playoff brackets
export function DivisionSeasonEditor({ scope }: { scope: GroupScope }) {
  const [tab, setTab] = useState<"groups" | "playoffs">("groups");
  return (
    <div className="space-y-4">
      <Segmented
        size="sm"
        className="w-56"
        value={tab}
        onChange={setTab}
        options={[
          { value: "groups", label: "Groups" },
          { value: "playoffs", label: "Playoffs" },
        ]}
      />
      {tab === "groups" ? (
        <GroupsEditor scope={scope} />
      ) : (
        <PlayoffsTab scope={scope} />
      )}
    </div>
  );
}

function useGroupData(scope: GroupScope) {
  const keys = groupKeys(scope);
  const groups = useQuery({
    queryKey: keys.groups,
    queryFn: () => listGroups(scope),
  });
  const candidates = useQuery({
    queryKey: keys.candidates,
    queryFn: () => listGroupCandidateTeams(scope),
  });
  return { groups, candidates };
}

function GroupsEditor({ scope }: { scope: GroupScope }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const { groups, candidates } = useGroupData(scope);
  // The group being edited, or "new"
  const [editing, setEditing] = useState<string>("new");
  // Bumped after each save, so the form starts fresh even when it stays on
  // "new" (its teams would otherwise stay ticked, now in the created group)
  const [formVersion, setFormVersion] = useState(0);

  // The league page shows groups too, so its cached copy goes stale
  const reload = () =>
    Promise.all([
      ...Object.values(groupKeys(scope)).map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
      queryClient.invalidateQueries({ queryKey: ["public"] }),
    ]);

  const remove = async (group: Group) => {
    const ok = await confirm({
      title: `Delete ${group.name}?`,
      description: "Its teams become ungrouped.",
      confirmLabel: "Delete group",
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteGroup(group.id);
      if (editing === group.id) setEditing("new");
      await reload();
      toast.success(`Deleted ${group.name}`);
    } catch (err) {
      toast.error("Couldn't delete the group", apiError(err, "Try again."));
    }
  };

  const error = groups.error ?? candidates.error;
  if (error) {
    return (
      <LoadError
        message={apiError(error, "Couldn't load groups.")}
        onRetry={reload}
      />
    );
  }
  if (groups.isLoading || candidates.isLoading) return <Loading />;

  const list = groups.data ?? [];
  const group = list.find((g) => g.id === editing);

  const tabClass = (active: boolean) =>
    cn(
      "flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm transition-colors",
      active
        ? "border-primary bg-primary/10 text-foreground"
        : "text-muted-foreground hover:bg-muted hover:text-foreground border-transparent",
    );

  return (
    <Panel
      title="Groups"
      description={
        list.length
          ? `${plural(list.length, "group")}. Pick one to edit it.`
          : "None yet. Create the first below."
      }
    >
      {/* One tab per group, then the new-group form's */}
      <div className="mb-4 flex flex-wrap gap-1.5 border-b pb-3">
        {list.map((g) => (
          <button
            key={g.id}
            type="button"
            onClick={() => setEditing(g.id)}
            className={tabClass(editing === g.id)}
            title={TIEBREAKERS.find((t) => t.value === g.tiebreaker)?.label}
          >
            <span className="font-medium">{g.name}</span>
            <span className="bg-muted text-muted-foreground rounded px-1.5 text-xs tabular-nums">
              {g.teams.length}
            </span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => setEditing("new")}
          className={tabClass(editing === "new")}
        >
          <Plus className="size-4" /> New group
        </button>
      </div>
      <GroupForm
        key={`${editing}-${formVersion}`}
        scope={scope}
        group={group}
        candidates={candidates.data ?? []}
        onSaved={async () => {
          await reload();
          setEditing("new");
          setFormVersion((v) => v + 1);
        }}
        onCancel={() => setEditing("new")}
        onDelete={group && (() => remove(group))}
      />
    </Panel>
  );
}

function GroupForm({
  scope,
  group,
  candidates,
  onSaved,
  onCancel,
  onDelete,
}: {
  scope: GroupScope;
  group?: Group;
  candidates: GroupCandidateTeam[];
  onSaved: () => Promise<void>;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(group?.name ?? "");
  const [tiebreaker, setTiebreaker] = useState<GroupTiebreaker>(
    group?.tiebreaker ?? "overall_record",
  );
  const [teamIds, setTeamIds] = useState(
    () => new Set(group?.teams.map((t) => t.id) ?? []),
  );
  const [filter, setFilter] = useState("");
  const [saving, setSaving] = useState(false);

  const toggle = (teamId: string, on: boolean) =>
    setTeamIds((current) => {
      const next = new Set(current);
      if (on) next.add(teamId);
      else next.delete(teamId);
      return next;
    });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("Name the group first");
      return;
    }
    const data = { name: name.trim(), tiebreaker, team_ids: [...teamIds] };
    setSaving(true);
    try {
      if (group) await updateGroup(group.id, data);
      else await createGroup({ ...data, ...scope });
      await onSaved();
      toast.success(`${group ? "Updated" : "Created"} ${data.name}`);
    } catch (err) {
      toast.error("Couldn't save the group", apiError(err, "Try again."));
    } finally {
      setSaving(false);
    }
  };

  const q = filter.trim().toLowerCase();
  const visible = candidates.filter((t) => t.name.toLowerCase().includes(q));

  return (
    <form onSubmit={save}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h4 className="font-semibold">
            {group ? `Edit ${group.name}` : "New group"}
          </h4>
          <p className="text-muted-foreground text-xs">
            Greyed-out teams are already in another group.
          </p>
        </div>
        {onDelete && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-red-400 hover:text-red-300"
            onClick={onDelete}
          >
            <Trash2 /> Delete group
          </Button>
        )}
      </div>
      <div className="grid gap-4 @xl:grid-cols-2">
        <Field label="Name" htmlFor="group-name">
          <Input
            id="group-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Group A"
          />
        </Field>
        <Field label="Tiebreaker" htmlFor="group-tiebreaker">
          <Select
            value={tiebreaker}
            onValueChange={(value) => setTiebreaker(value as GroupTiebreaker)}
          >
            <SelectTrigger id="group-tiebreaker" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TIEBREAKERS.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

      <div className="mt-4 mb-1.5 flex flex-wrap items-end justify-between gap-2">
        <span className="text-muted-foreground text-xs">
          Teams ({teamIds.size} selected)
        </span>
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter teams"
          className="h-8 w-48"
        />
      </div>
      {candidates.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No teams in this division's competitions or events this season.
        </p>
      ) : (
        <div className="grid max-h-96 grid-cols-1 gap-1 overflow-y-auto rounded-lg border p-2 @xl:grid-cols-2">
          {visible.map((team) => {
            const taken = team.group_id !== null && team.group_id !== group?.id;
            return (
              <label
                key={team.id}
                className={cn(
                  "flex items-center gap-2 rounded px-2 py-1",
                  taken
                    ? "cursor-not-allowed opacity-40"
                    : "hover:bg-muted cursor-pointer",
                )}
              >
                <Checkbox
                  checked={teamIds.has(team.id)}
                  disabled={taken}
                  onCheckedChange={(checked) =>
                    toggle(team.id, checked === true)
                  }
                />
                <Logo
                  type="team"
                  src={team.picture ?? undefined}
                  alt=""
                  className="size-5 shrink-0 rounded-sm"
                />
                <span className="truncate text-sm">{team.name}</span>
                {taken && (
                  <Pill className="ml-auto shrink-0">{team.group_name}</Pill>
                )}
              </label>
            );
          })}
        </div>
      )}

      <div className="mt-4 flex gap-2">
        <Button type="submit" disabled={saving}>
          {saving && <Spinner />}
          {group ? "Save group" : "Create group"}
        </Button>
        {group && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

function PlayoffsTab({ scope }: { scope: GroupScope }) {
  // Teams that can get a bye: the division season's teams
  const { candidates } = useGroupData(scope);
  if (candidates.error) {
    return (
      <LoadError
        message={apiError(
          candidates.error,
          "Couldn't load this division's teams.",
        )}
        onRetry={candidates.refetch}
      />
    );
  }
  if (candidates.isLoading) return <Loading />;
  return <PlayoffsEditor scope={scope} teams={candidates.data ?? []} />;
}
