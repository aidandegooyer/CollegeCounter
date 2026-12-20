import { Radio } from "lucide-react";
import { cn } from "@/lib/utils";
// The blinking, glowing red radio of the home page's Live Matches widget
import "@/pages/Home/LiveMatchesWidget.css";

export function LiveIndicator({ className }: { className?: string }) {
  return (
    <Radio
      role="img"
      aria-label="Live"
      className={cn(
        "animate-radio-blink size-4 shrink-0 text-red-500",
        className,
      )}
    />
  );
}
