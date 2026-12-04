import * as React from "react";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { cn } from "@/lib/utils";

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "flex h-10 w-full rounded-xl border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-[#070D1B] px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 disabled:cursor-not-allowed disabled:opacity-50 transition",
      className
    )}
    {...props}
  />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      "flex min-h-[96px] w-full rounded-xl border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-[#070D1B] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 disabled:cursor-not-allowed disabled:opacity-50 transition",
      className
    )}
    {...props}
  />
));
Textarea.displayName = "Textarea";

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, children, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      "flex h-10 w-full rounded-xl border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-[#070D1B] px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 disabled:cursor-not-allowed disabled:opacity-50 transition",
      className
    )}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = "Select";

export function Badge({
  children,
  variant = "default",
  className,
}: {
  children: React.ReactNode;
  variant?: "default" | "emerald" | "amber" | "rose" | "blue" | "slate";
  className?: string;
}) {
  const styles: Record<string, string> = {
    default: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
    emerald:
      "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30",
    amber:
      "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30",
    rose: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30",
    blue: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30",
    slate:
      "bg-slate-500/15 text-slate-600 dark:text-slate-300 border border-slate-500/20",
  };

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium",
        styles[variant],
        className
      )}
    >
      {children}
    </span>
  );
}

export function Switch({
  checked,
  onCheckedChange,
  disabled,
  id,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-700"
      )}
    >
      <span
        className={cn(
          "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200",
          checked ? "translate-x-5" : "translate-x-0"
        )}
      />
    </button>
  );
}

export function SetupRequiredBanner({
  title,
  description,
  missingVars,
}: {
  title: string;
  description: string;
  missingVars?: string[];
}) {
  return (
    <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
        <div className="space-y-1.5">
          <p className="font-semibold">Setup Required — {title}</p>
          <p className="text-xs leading-relaxed opacity-90">{description}</p>
          {missingVars && missingVars.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {missingVars.map((v) => (
                <code
                  key={v}
                  className="rounded-md bg-amber-950/15 dark:bg-amber-950/60 px-2 py-0.5 font-mono text-[11px]"
                >
                  {v}
                </code>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function StatusNotice({
  type = "info",
  message,
}: {
  type?: "info" | "success" | "warning";
  message: string;
}) {
  const Icon =
    type === "success" ? CheckCircle2 : type === "warning" ? AlertTriangle : Info;
  const cls =
    type === "success"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
      : type === "warning"
      ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
      : "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";

  return (
    <div className={cn("flex items-center gap-2.5 rounded-xl border p-3 text-xs", cls)}>
      <Icon className="h-4 w-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}
