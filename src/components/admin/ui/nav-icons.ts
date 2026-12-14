import type { ComponentType } from "react";
import {
  Activity, BarChart3, Bell, Bot, BrainCircuit, CalendarClock, Coins, Cpu, CreditCard, Filter, Flag, Gift, Headset, LayoutDashboard,
  Mail, Plug, ScrollText, Server, Settings, ShieldCheck, SlidersHorizontal, UserCog, Users,
} from "lucide-react";
import type { AdminNavIcon } from "@/lib/admin/admin-nav";

export const NAV_ICONS: Record<AdminNavIcon, ComponentType<{ "aria-hidden"?: boolean | "true" }>> = {
  dashboard: LayoutDashboard, health: Activity, users: Users, support: Headset, engagement: BarChart3, analytics: Filter, features: Flag,
  config: SlidersHorizontal, notifications: Bell, templates: Mail, ai: Bot, models: Cpu, usage: Coins, memory: BrainCircuit,
  billing: CreditCard, referrals: Gift, jobs: CalendarClock, integrations: Plug, infrastructure: Server, incidents: ScrollText,
  security: ShieldCheck, roles: UserCog, settings: Settings,
};
