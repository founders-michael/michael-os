"use client";

import { createContext, useContext, type ReactNode } from "react";
import { FULL_ACCESS, type FeatureAccess, type FeatureKey } from "@/lib/features";

const Context = createContext<FeatureAccess>(FULL_ACCESS);

/** What the server decided this person has (proxy.ts refuses the rest whatever the page shows). */
export function FeatureAccessProvider({ access, children }: { access: FeatureAccess; children: ReactNode }) {
  return <Context.Provider value={access}>{children}</Context.Provider>;
}

/** For a part of a screen that belongs to a feature of its own, such as the planner on the calendar. */
export function useFeatureOn(key: FeatureKey) {
  return !useContext(Context).off.includes(key);
}
