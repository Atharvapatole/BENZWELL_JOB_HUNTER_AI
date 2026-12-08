"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  Bot,
  Briefcase,
  Building2,
  Cpu,
  FileText,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  Send,
  Settings,
  ShieldAlert,
  Sliders,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { cn } from "@/lib/utils";

export type DashboardTab =
  | "overview"
  | "agent"
  | "hunter"
  | "jobs"
  | "dream"
  | "applications"
  | "interview"
  | "resume"
  | "telegram"
  | "automation"
  | "usage"
  | "account";

const NAV_ITEMS: Array<{ id: DashboardTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "agent", label: "3D AI Career Agent", icon: Sparkles },
  { id: "hunter", label: "AI Job Hunter", icon: Bot },
  { id: "jobs", label: "Find Jobs", icon: Search },
  { id: "dream", label: "Dream Companies", icon: Building2 },
  { id: "applications", label: "My Applications", icon: Briefcase },
  { id: "interview", label: "Interview Coach", icon: GraduationCap },
  { id: "resume", label: "Resume Studio", icon: FileText },
  { id: "telegram", label: "Telegram Notifications", icon: Send },
  { id: "automation", label: "Automation Settings", icon: Sliders },
  { id: "usage", label: "AI Usage", icon: Cpu },
  { id: "account", label: "Account Settings", icon: Settings },
];

export function DashboardShell({
  activeTab,
  onTabChange,
  userEmail,
  userName,
  isSuperadmin,
  agentActive,
  children,
}: {
  activeTab: DashboardTab;
  onTabChange: (tab: DashboardTab) => void;
  userEmail: string;
  userName: string;
  isSuperadmin: boolean;
  agentActive: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    toast.success("Logged out");
    router.push("/login");
    router.refresh();
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        <div className="flex items-center justify-between px-1">
          <Link href="/">
            <BrandLogo size="sm" showSubtitle />
          </Link>
          <button
            type="button"
            className="lg:hidden text-slate-400"
            onClick={() => setMobileOpen(false)}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onTabChange(item.id);
                  setMobileOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition cursor-pointer text-left",
                  active
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/25"
                    : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4">
        {isSuperadmin && (
          <Link href="/admin" className="block">
            <Button variant="secondary" size="sm" className="w-full justify-start">
              <ShieldAlert className="h-4 w-4 text-amber-400" />
              Superadmin Panel
            </Button>
          </Link>
        )}

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070D1B] p-3">
          <p className="text-xs font-semibold truncate">{userName || "BENZWELL User"}</p>
          <p className="text-[11px] text-slate-500 truncate">{userEmail}</p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={handleLogout}
          className="w-full justify-start text-rose-500 hover:text-rose-400"
        >
          <LogOut className="h-4 w-4" /> Sign Out
        </Button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#060B18]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-68 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1324] sticky top-0 h-screen overflow-y-auto">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 bg-white dark:bg-[#0B1324] border-r border-slate-200 dark:border-slate-800 h-full overflow-y-auto">
            {sidebarContent}
          </div>
          <div className="flex-1 bg-black/50" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 dark:border-slate-800 bg-white/85 dark:bg-[#0B1324]/85 backdrop-blur-xl px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="lg:hidden rounded-lg border border-slate-200 dark:border-slate-700 p-2"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="text-base sm:text-lg font-bold tracking-tight">
              {NAV_ITEMS.find((n) => n.id === activeTab)?.label}
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            <Badge variant={agentActive ? "emerald" : "amber"}>
              <Activity className="h-3 w-3" />
              Agent {agentActive ? "Active" : "Paused"}
            </Badge>
            <ThemeToggle />
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto space-y-6">
          {children}
        </main>
      </div>
    </div>
  );
}
