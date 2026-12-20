import { NavLink } from "react-router";
import Logo from "@/components/Logo";
import { LiveIndicator } from "@/components/LiveIndicator";
import type {
  PlayoffBracket as Bracket,
  PlayoffSlot,
  PlayoffTeam,
} from "@/services/api";

export interface SlotKey {
  round: number;
  position: number;
}

interface PlayoffBracketProps {
  bracket: Bracket;
  // Admin editing: slots become buttons, and the selected one is outlined
  onSlotClick?: (slot: SlotKey) => void;
  selected?: SlotKey | null;
}

// Which next-round slot each slot of a round feeds: consecutive runs of
// slots share one, as evenly as the counts allow (8 -> 4 pairs them; 5 -> 2
// makes runs of 3 and 2). Null when the next round has more slots, so
// nothing joins them.
function feeds(size: number, next: number): number[] | null {
  if (next > size) return null;
  return Array.from(
    { length: size },
    (_, i) => Math.floor((i * next) / size) + 1,
  );
}

interface Layout {
  // Per round: the slots grouped by the next-round slot they feed, each
  // slot with its weight (how much height it gets)
  groups: { position: number; weight: number }[][];
  // Whether lines join this round's slots to the next round's
  joined: boolean;
}

// Each first-round slot gets a weight of 1, and a later slot the total of
// the slots feeding it, so every slot sits level with the middle of its
// feeders; the connector lines rely on that. When a round has more slots
// than the one before, its weights restart at 1 and no lines join them.
function layout(sizes: number[]): Layout[] {
  let weights = Array.from({ length: sizes[0] ?? 0 }, () => 1);
  return sizes.map((size, r) => {
    const next = sizes[r + 1];
    const map = next === undefined ? null : feeds(size, next);
    const groups: { position: number; weight: number }[][] = [];
    weights.forEach((weight, i) => {
      const slot = { position: i + 1, weight };
      const target = map?.[i];
      const last = groups[groups.length - 1];
      if (map && last && map[last[0].position - 1] === target) last.push(slot);
      else groups.push([slot]);
    });
    if (next !== undefined) {
      weights = map
        ? Array.from({ length: next }, (_, k) =>
            groups[k] ? groups[k].reduce((sum, g) => sum + g.weight, 0) : 1,
          )
        : Array.from({ length: next }, () => 1);
    }
    return { groups, joined: !!map };
  });
}

// One column per round, with each round's match slots as the admin set them.
export function PlayoffBracket({
  bracket,
  onSlotClick,
  selected,
}: PlayoffBracketProps) {
  const filled = new Map(
    bracket.slots.map((slot) => [`${slot.round}-${slot.position}`, slot]),
  );
  const columns = layout(bracket.round_sizes);

  const cell = (
    round: number,
    position: number,
    weight: number,
    fedFromLeft: boolean,
  ) => (
    <div
      key={position}
      className="relative flex items-center py-2"
      style={{ flexGrow: weight, flexBasis: 0 }}
    >
      {fedFromLeft && (
        <div className="bg-border absolute top-1/2 -left-4 h-0.5 w-4" />
      )}
      <SlotCard
        slot={filled.get(`${round}-${position}`)}
        selected={selected?.round === round && selected?.position === position}
        onClick={onSlotClick && (() => onSlotClick({ round, position }))}
      />
    </div>
  );

  return (
    <div className="overflow-x-auto pb-2">
      <div className="flex min-w-max gap-8">
        {columns.map(({ groups, joined }, index) => {
          const round = index + 1;
          const fedFromLeft = index > 0 && columns[index - 1].joined;
          return (
            <div key={round} className="flex w-56 flex-col">
              <h4 className="text-muted-foreground mb-1 text-center text-xs font-semibold tracking-wide uppercase">
                {bracket.round_names[index]}
              </h4>
              <div className="flex flex-1 flex-col">
                {groups.map((group, g) => {
                  const total = group.reduce((sum, s) => sum + s.weight, 0);
                  const first = group[0].weight / 2 / total;
                  const last = group[group.length - 1].weight / 2 / total;
                  return (
                    <div
                      key={g}
                      className="relative flex flex-col"
                      style={{ flexGrow: total, flexBasis: 0 }}
                    >
                      {group.map((slot) =>
                        cell(round, slot.position, slot.weight, fedFromLeft),
                      )}
                      {joined &&
                        (group.length > 1 ? (
                          // A "]" joining the group's slots to the next round
                          <div
                            className="border-border absolute -right-4 w-4 rounded-r-md border-y-2 border-r-2"
                            style={{
                              top: `${first * 100}%`,
                              bottom: `${last * 100}%`,
                            }}
                          />
                        ) : (
                          <div className="bg-border absolute top-1/2 -right-4 h-0.5 w-4" />
                        ))}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SlotCard({
  slot,
  selected,
  onClick,
}: {
  slot?: PlayoffSlot;
  selected: boolean;
  onClick?: () => void;
}) {
  const match = slot?.match;
  const live = match?.status === "in_progress";
  const played = match && (match.status === "completed" || live);

  const rows = match ? (
    <>
      <TeamRow
        team={match.team1}
        score={played ? match.score_team1 : undefined}
        result={result(match.winner_id, match.team1.id)}
      />
      <TeamRow
        team={match.team2}
        score={played ? match.score_team2 : undefined}
        result={result(match.winner_id, match.team2.id)}
      />
      {live && (
        // Sits on the card's top edge, like a badge
        <span className="bg-card absolute -top-2 right-2 flex items-center gap-1 rounded border-t-0! px-1 text-[0.65rem] font-semibold text-red-500">
          <LiveIndicator className="size-3" /> LIVE
        </span>
      )}
    </>
  ) : slot?.bye_team ? (
    <>
      <TeamRow team={slot.bye_team} result="winner" />
      <PlaceholderRow label="BYE" />
    </>
  ) : (
    <>
      <PlaceholderRow label="TBD" />
      <PlaceholderRow label="TBD" />
    </>
  );

  const className = `bg-card relative block w-full divide-y rounded-lg border-2 text-left text-sm transition-colors ${
    selected
      ? "border-primary"
      : live
        ? "border-red-500/60 hover:border-red-500"
        : "hover:border-muted-foreground/50"
  }`;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${className} cursor-pointer`}
      >
        {rows}
      </button>
    );
  }
  if (match) {
    return (
      <NavLink to={`/matches/${match.id}`} className={className}>
        {rows}
      </NavLink>
    );
  }
  return <div className={className}>{rows}</div>;
}

type Result = "winner" | "loser" | "undecided";

function result(winnerId: string | null, teamId: string): Result {
  if (!winnerId) return "undecided";
  return winnerId === teamId ? "winner" : "loser";
}

function TeamRow({
  team,
  score,
  result,
}: {
  team: PlayoffTeam;
  score?: number;
  result: Result;
}) {
  return (
    <div
      className={`flex items-center gap-2 px-2 py-1.5 ${
        result === "winner"
          ? "font-semibold"
          : result === "loser"
            ? "text-muted-foreground"
            : ""
      }`}
    >
      <Logo
        src={team.picture ?? undefined}
        className="h-5 w-5 shrink-0 rounded-sm"
        alt=""
        type="team"
      />
      <span className="min-w-0 flex-1 truncate">{team.name}</span>
      {score !== undefined && <span className="font-mono">{score}</span>}
    </div>
  );
}

function PlaceholderRow({ label }: { label: string }) {
  return (
    <div className="text-muted-foreground flex items-center gap-2 px-2 py-1.5">
      <span className="h-5 w-5 shrink-0" />
      <span className="text-xs tracking-wide">{label}</span>
    </div>
  );
}
