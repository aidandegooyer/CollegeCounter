import { useEffect, useRef, useState } from "react";
import { Download, ImageUp, RotateCcw, X } from "lucide-react";
import { domToPng } from "modern-screenshot";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Spinner } from "@/components/ui/shadcn-io/spinner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  usePublicTeams,
  usePublicSeasons,
  usePublicRankings,
  usePublicRankingItems,
} from "@/services/hooks";
import wordmark from "@/assets/cc_wordmark_stacked.png";
import Logo from "@/components/Logo";
import RankChange from "@/components/RankChange";
import { fetchProxiedImage } from "@/services/api";
import { isStoredPicture } from "@/lib/images";
import { cn } from "@/lib/utils";
import { Field, PageHeader, Panel, Segmented } from "../components/ui";
import { usePersistentState } from "../lib/persist";
import { useToast } from "../lib/feedback";

const WIDTH = 900;
const HEIGHT = 1100;

// Data, blob, same-origin and CDN pictures can be drawn into the export
// directly. Compare whole origins: a host merely containing the site's (like
// img.collegecounter.org) is a different origin.
function needsProxy(url: string) {
  if (url.startsWith("data:") || url.startsWith("blob:")) return false;
  if (isStoredPicture(url)) return false;
  try {
    return new URL(url, window.location.href).origin !== window.location.origin;
  } catch {
    return true;
  }
}

type Mode = "10" | "25";

const defaultTitle = (mode: Mode) => `TOP ${mode} TEAMS`;

const DEFAULT_STYLE = {
  title: defaultTitle("10"),
  titleColor: "#ffffff",
  textColor: "#ffffff",
  rowColor: "rgba(6, 10, 32, 0.85)",
  showRankChange: false,
  // The top 25's own setting: its tiles have room for the arrows
  showRankChange25: true,
};

export default function GraphicPage() {
  const toast = useToast();
  // Kept through a reload, so a half-made graphic isn't lost
  const [style, setStyle] = usePersistentState("graphic:style", DEFAULT_STYLE);
  const [mode, setMode] = usePersistentState<Mode>("graphic:mode", "10");
  const teamCount = Number(mode);
  const [backgroundImage, setBackgroundImage] = usePersistentState(
    "graphic:background",
    "",
  );
  const [seasonFilter, setSeasonFilter] = usePersistentState<string>(
    "graphic:season",
    import.meta.env.VITE_CURRENT_SEASON_ID || "",
  );
  // The week picked; until one is picked, the newest week
  const [pickedRankingWeek, setPickedRankingWeek] = usePersistentState<
    string | null
  >("graphic:week", null);
  const [downloading, setDownloading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof typeof DEFAULT_STYLE>(
    key: K,
    value: (typeof DEFAULT_STYLE)[K],
  ) => setStyle((prev) => ({ ...prev, [key]: value }));

  const rankChangeKey = mode === "25" ? "showRankChange25" : "showRankChange";
  // A look saved before a setting existed lacks it
  const showRankChange = style[rankChangeKey] ?? DEFAULT_STYLE[rankChangeKey];

  const changeMode = (next: Mode) => {
    setMode(next);
    // Follow the mode, unless the title was changed to something else
    if (style.title === defaultTitle(mode)) set("title", defaultTitle(next));
  };

  const { data: seasonsData } = usePublicSeasons({
    sort: "start_date",
    order: "desc",
    page_size: 50,
  });

  const { data: rankingsData } = usePublicRankings(
    { season_id: seasonFilter, sort: "date", order: "desc", page_size: 100 },
    { enabled: !!seasonFilter },
  );

  // A picked week that has since been deleted falls back to the newest
  const pickedWeekGone =
    !!rankingsData &&
    pickedRankingWeek !== "current" &&
    !rankingsData.results.some((r) => r.id === pickedRankingWeek);
  const rankingWeekFilter =
    (pickedWeekGone ? null : pickedRankingWeek) ?? rankingsData?.results[0]?.id;
  const isCurrentRankings =
    !rankingWeekFilter || rankingWeekFilter === "current";

  const { data: currentData, isLoading: isLoadingCurrent } = usePublicTeams(
    {
      sort: "elo",
      order: "desc",
      page: 1,
      page_size: teamCount,
      ...(seasonFilter && { season_id: seasonFilter }),
    },
    { enabled: isCurrentRankings },
  );

  const { data: historicalData, isLoading: isLoadingHistorical } =
    usePublicRankingItems(
      {
        ranking_id: rankingWeekFilter || "",
        page: 1,
        page_size: teamCount,
        sort: "rank",
        order: "asc",
      },
      { enabled: !isCurrentRankings && !!rankingWeekFilter },
    );

  // Ranking to measure rank changes against, as on the rankings page: the
  // week before the selected one, or the latest week for live rankings
  const previousRankingId = (() => {
    const rankings = rankingsData?.results ?? [];
    if (isCurrentRankings) return rankings[0]?.id;
    const index = rankings.findIndex((r) => r.id === rankingWeekFilter);
    return index >= 0 ? rankings[index + 1]?.id : undefined;
  })();

  const { data: previousRankingData } = usePublicRankingItems(
    {
      ranking_id: previousRankingId || "",
      page: 1,
      page_size: 1000,
      sort: "rank",
      order: "asc",
    },
    { enabled: showRankChange && !!previousRankingId },
  );

  const previousRanks: Record<string, number> = Object.fromEntries(
    (previousRankingData?.results ?? []).map((item) => [
      item.team.id,
      item.rank,
    ]),
  );

  const isLoading = isCurrentRankings ? isLoadingCurrent : isLoadingHistorical;

  const topTeams = (() => {
    if (isCurrentRankings) return currentData?.results ?? [];
    return (historicalData?.results ?? []).map((item) => ({
      id: item.team.id,
      name: item.team.name,
      picture: item.team.picture,
      school_name: item.team.school_name,
      elo: item.elo, // The Elo as of that week
    }));
  })();

  // External pictures go through the backend proxy so the PNG export can draw
  // them. The proxy needs the auth token, which an <img src> can't send, so
  // fetch each one and show it from a blob URL.
  const [proxiedPictures, setProxiedPictures] = useState<
    Record<string, string>
  >({});
  const externalPictures = topTeams
    .map((team) => team.picture)
    .filter((picture): picture is string => !!picture && needsProxy(picture));
  const externalPicturesKey = externalPictures.join("\n");

  useEffect(() => {
    let cancelled = false;
    const objectUrls: string[] = [];
    Promise.all(
      externalPictures.map(async (picture) => {
        try {
          const objectUrl = URL.createObjectURL(
            await fetchProxiedImage(picture),
          );
          objectUrls.push(objectUrl);
          return [picture, objectUrl] as const;
        } catch (error) {
          console.error("Error proxying picture:", picture, error);
          return null;
        }
      }),
    ).then((entries) => {
      if (!cancelled) {
        setProxiedPictures(
          Object.fromEntries(entries.filter((entry) => entry !== null)),
        );
      }
    });
    return () => {
      cancelled = true;
      objectUrls.forEach((objectUrl) => URL.revokeObjectURL(objectUrl));
    };
    // externalPicturesKey stands in for externalPictures, a new array each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalPicturesKey]);

  const pictureSrc = (picture: string) =>
    needsProxy(picture) ? proxiedPictures[picture] : picture;

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => setBackgroundImage(e.target?.result as string);
    reader.readAsDataURL(file);
    event.target.value = "";
  };

  const previewRef = useRef<HTMLDivElement>(null);

  const download = async () => {
    const node = previewRef.current;
    if (!node) return;
    setDownloading(true);
    try {
      // Give proxied pictures a moment to finish loading
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const dataUrl = await domToPng(node, {
        width: WIDTH,
        height: HEIGHT,
        scale: 2, // 1800x2200px
        backgroundColor: "#000000",
      });
      const link = document.createElement("a");
      link.download = `college-counter-top-${mode}-${new Date().toISOString().split("T")[0]}.png`;
      link.href = dataUrl;
      link.click();
    } catch (error) {
      console.error("Error generating image:", error);
      toast.error(
        "Couldn't make the PNG",
        "Screenshot the preview instead (Cmd+Shift+4 on Mac, Win+Shift+S on Windows).",
      );
    } finally {
      setDownloading(false);
    }
  };

  // Scale the fixed-size preview to fit its column
  const frameRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.6);
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const observer = new ResizeObserver(([entry]) =>
      setScale(Math.min(1, entry.contentRect.width / WIDTH)),
    );
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <PageHeader
        title="Graphic"
        actions={
          <Button onClick={download} disabled={downloading || isLoading}>
            {downloading ? <Spinner /> : <Download />} Download PNG
          </Button>
        }
      />

      <div className="grid gap-4 @3xl:grid-cols-[300px_minmax(0,1fr)]">
        <div className="space-y-4">
          <Panel title="Rankings">
            <div className="space-y-3">
              <Segmented
                size="sm"
                value={mode}
                onChange={changeMode}
                options={[
                  { value: "10", label: "Top 10" },
                  { value: "25", label: "Top 25" },
                ]}
              />
              <Field label="Season">
                <Select
                  value={seasonFilter}
                  onValueChange={(v) => {
                    setSeasonFilter(v);
                    setPickedRankingWeek(null);
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select a season" />
                  </SelectTrigger>
                  <SelectContent>
                    {seasonsData?.results?.map((season) => (
                      <SelectItem key={season.id} value={season.id}>
                        {season.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Week">
                <Select
                  value={rankingWeekFilter}
                  onValueChange={setPickedRankingWeek}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select a week" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="current">Live (current Elo)</SelectItem>
                    {rankingsData?.results?.map((ranking) => (
                      <SelectItem key={ranking.id} value={ranking.id}>
                        {new Date(ranking.date).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={showRankChange}
                  onCheckedChange={(on) => set(rankChangeKey, on)}
                />
                Show rank change from the week before
              </label>
            </div>
          </Panel>

          <Panel
            title="Look"
            actions={
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  setStyle({ ...DEFAULT_STYLE, title: defaultTitle(mode) })
                }
                title="Reset look"
              >
                <RotateCcw />
              </Button>
            }
          >
            <div className="space-y-3">
              <Field label="Title">
                <Input
                  value={style.title}
                  onChange={(e) => set("title", e.target.value)}
                />
              </Field>
              <ColorField
                label="Title color"
                value={style.titleColor}
                onChange={(v) => set("titleColor", v)}
              />
              <ColorField
                label="Team text color"
                value={style.textColor}
                onChange={(v) => set("textColor", v)}
              />
              <Field
                label="Row background"
                hint="Any CSS color; use rgba() for see-through rows"
              >
                <Input
                  value={style.rowColor}
                  onChange={(e) => set("rowColor", e.target.value)}
                  className="font-mono text-xs"
                />
              </Field>
              <Field label="Background image">
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImageUp /> {backgroundImage ? "Replace" : "Choose image"}
                  </Button>
                  {backgroundImage && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setBackgroundImage("")}
                    >
                      <X /> Remove
                    </Button>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </div>
              </Field>
            </div>
          </Panel>
        </div>

        <Panel title="Preview" description={`${WIDTH * 2}×${HEIGHT * 2} PNG`}>
          <div ref={frameRef} className="w-full">
            <div style={{ height: HEIGHT * scale }} className="overflow-hidden">
              <div
                style={{
                  width: WIDTH,
                  height: HEIGHT,
                  transform: `scale(${scale})`,
                  transformOrigin: "top left",
                }}
              >
                <div
                  ref={previewRef}
                  className="relative overflow-hidden"
                  style={{ width: WIDTH, height: HEIGHT }}
                >
                  <div
                    className="absolute inset-0 z-0"
                    style={
                      backgroundImage
                        ? {
                            backgroundImage: `url(${backgroundImage})`,
                            backgroundSize: "cover",
                            backgroundPosition: "center",
                            filter: "blur(8px) brightness(75%)",
                          }
                        : { backgroundColor: "#000000" }
                    }
                  />
                  <div className="absolute inset-0 z-10 flex flex-col items-center justify-center p-8">
                    <h1
                      className={cn(
                        "font-block text-center tracking-wide",
                        mode === "25" ? "mb-6 text-7xl" : "mb-8 text-6xl",
                      )}
                      style={{ color: style.titleColor }}
                    >
                      {style.title}
                    </h1>
                    {isLoading ? (
                      <Spinner className="size-10 text-white" />
                    ) : mode === "25" ? (
                      <div className="grid w-185 grid-cols-5 gap-2.5">
                        {topTeams.map((team, index) => (
                          <div
                            key={team.id}
                            className="relative flex h-36 min-w-0 flex-col items-center rounded-lg border-2 px-1.5 pt-2"
                            style={{
                              color: style.textColor,
                              backgroundColor: style.rowColor,
                            }}
                          >
                            <span className="absolute top-1 left-2 text-lg font-bold">
                              {index + 1}
                            </span>
                            {showRankChange &&
                              previousRanks[team.id] !== undefined && (
                                <RankChange
                                  change={previousRanks[team.id] - (index + 1)}
                                  className="absolute top-1.5 right-1.5 text-sm font-semibold [&_svg]:mr-0.5"
                                  iconClassName="h-4 w-4"
                                />
                              )}
                            {team.picture && pictureSrc(team.picture) ? (
                              <img
                                src={pictureSrc(team.picture)}
                                alt={team.name}
                                className="mt-5 size-19 rounded-md object-contain"
                                crossOrigin="anonymous"
                              />
                            ) : (
                              <Logo type="team" className="mt-5 size-19" />
                            )}
                            <span className="flex w-full flex-1 items-center justify-center">
                              <span className="line-clamp-2 text-center text-[13px] leading-tight font-medium break-words">
                                {team.name}
                              </span>
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="w-150 space-y-2">
                        {topTeams.map((team, index) => (
                          <div
                            key={team.id}
                            className="flex items-center justify-between rounded-lg border-2 px-4 py-1.5"
                            style={{
                              color: style.textColor,
                              backgroundColor: style.rowColor,
                            }}
                          >
                            <div className="flex items-center gap-3">
                              <span className="w-8 text-center text-2xl font-bold">
                                {index + 1}
                              </span>
                              {team.picture && pictureSrc(team.picture) && (
                                <img
                                  src={pictureSrc(team.picture)}
                                  alt={team.name}
                                  className="h-12 w-12 rounded object-cover"
                                  crossOrigin="anonymous"
                                />
                              )}
                              <div>
                                <div className="text-2xl font-semibold">
                                  {team.name}
                                </div>
                                {team.school_name && (
                                  <div className="text-2xl opacity-80">
                                    {team.school_name}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-3">
                              {showRankChange &&
                                previousRanks[team.id] !== undefined && (
                                  <RankChange
                                    change={previousRanks[team.id] - (index + 1)}
                                    className="text-2xl"
                                    iconClassName="h-6 w-6"
                                  />
                                )}
                              <div className="bg-secondary shadow-secondary/30 rounded-md px-2 py-1 font-mono text-xl shadow-xl">
                                {Math.round(team.elo)}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <div
                      className={cn(
                        "flex items-center",
                        mode === "25" ? "mt-7" : "mt-8",
                      )}
                      style={{ color: style.textColor }}
                    >
                      {mode === "25" ? (
                        <img
                          src={wordmark}
                          alt="College Counter"
                          // Evens out the blank space on the file's right
                          className="h-26 translate-x-2"
                        />
                      ) : (
                        <>
                          <Logo type="cc" className="h-24 w-24 rounded-md" />
                          <div className="ml-2">
                            <h1 className="text-5xl!">College</h1>
                            <h1 className="text-5xl!">Counter</h1>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label}>
      <div className="flex gap-2">
        <Input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-14 p-1"
        />
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="font-mono text-xs"
        />
      </div>
    </Field>
  );
}
