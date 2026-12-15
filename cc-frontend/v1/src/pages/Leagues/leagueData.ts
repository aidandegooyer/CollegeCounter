import pclLogo from "@/assets/league_temp/pcl_logo.jpg";
import neccLogo from "@/assets/league_temp/necc_logo.png";
import longhornLogo from "@/assets/league_temp/longhorn_logo.png";
import cclLogo from "@/assets/league_temp/ccl_logo.png";

export interface League {
  // URL segment for the league's page, /leagues/<slug>
  slug: string;
  title: string;
  // Shown under the title on the league's page
  fullName: string;
  // Short name shown in the logo placeholder until a logo is added
  abbreviation: string;
  description: string;
  logo?: string;
  // Dark logos get a light backdrop so they show on the dark theme
  logoOnLight?: boolean;
  website?: string;
}

// Each league's divisions, and their competitions and events, are set up in
// Admin > Leagues.
// TODO: add descriptions and websites once provided
export const LEAGUES: League[] = [
  {
    slug: "pcl",
    title: "PCL",
    fullName: "PlayVS College League",
    abbreviation: "PCL",
    logo: pclLogo,
    description:
      "League description coming soon. A brief overview of the league, its format and who competes will go here.",
  },
  {
    slug: "necc",
    title: "NECC",
    fullName: "National Esports Collegiate Conference",
    abbreviation: "NECC",
    logo: neccLogo,
    logoOnLight: true,
    description:
      "League description coming soon. A brief overview of the league, its format and who competes will go here.",
  },
  {
    slug: "longhorn",
    title: "Longhorn League",
    fullName: "Longhorn League",
    abbreviation: "LHL",
    logo: longhornLogo,
    description:
      "League description coming soon. A brief overview of the league, its format and who competes will go here.",
  },
  {
    slug: "ccl",
    title: "Canadian Collegiate League (CCL)",
    fullName: "Canadian Collegiate League",
    abbreviation: "CCL",
    logo: cclLogo,
    description:
      "League description coming soon. A brief overview of the league, its format and who competes will go here.",
  },
];
