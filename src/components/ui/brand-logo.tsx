import React from "react";
import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

export function BrandLogo({
  size = "md",
  showSubtitle = false,
  className,
}: {
  size?: "sm" | "md" | "lg";
  showSubtitle?: boolean;
  className?: string;
}) {
  const iconSize = size === "sm" ? "h-7 w-7" : size === "lg" ? "h-11 w-11" : "h-9 w-9";
  const textSize = size === "sm" ? "text-base" : size === "lg" ? "text-2xl" : "text-lg";

  return (
    <div className={cn("inline-flex items-center gap-2.5", className)}>
      <div
        className={cn(
          iconSize,
          "relative flex items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 via-emerald-500 to-teal-600 text-slate-950 shadow-lg shadow-emerald-500/25 ring-1 ring-emerald-300/40"
        )}
      >
        <Sparkles className={size === "sm" ? "h-4 w-4" : "h-5 w-5"} strokeWidth={2.2} />
      </div>
      <div className="flex flex-col leading-none">
        <span className={cn("font-bold tracking-tight text-slate-900 dark:text-white", textSize)}>
          BENZWELL <span className="text-emerald-500">AI</span>
        </span>
        {showSubtitle && (
          <span className="mt-0.5 text-[10px] font-medium uppercase tracking-widest text-slate-500 dark:text-slate-400">
            Autonomous Job Hunter
          </span>
        )}
      </div>
    </div>
  );
}
