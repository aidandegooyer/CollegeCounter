import pclLogo from "@/assets/league_temp/pcl_logo.jpg";
import neccLogo from "@/assets/league_temp/necc_logo.png";
import longhornLogo from "@/assets/league_temp/longhorn_logo.png";
import cclLogo from "@/assets/league_temp/ccl_logo.png";

// Logos built into the site for its first leagues, shown when the league has
// none of its own (or its own won't load). Keyed by slug, which can't change.
const BUILT_IN_LOGOS: Record<string, string> = {
  pcl: pclLogo,
  necc: neccLogo,
  longhorn: longhornLogo,
  ccl: cclLogo,
};

export const builtInLeagueLogo = (slug: string): string | undefined =>
  BUILT_IN_LOGOS[slug];
