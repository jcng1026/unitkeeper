import type { Settings, SettingsUpdate } from "@unitkeeper/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "./client.ts";

export const settingsKey = ["settings"] as const;

/** US-34 (FR-SET-001): the business settings in force. Admins only. */
export function useSettings() {
  return useQuery({
    queryKey: settingsKey,
    queryFn: async () => (await api<{ settings: Settings }>("GET", "/settings")).settings,
  });
}

export const settingsApi = {
  save: async (update: SettingsUpdate) =>
    (await api<{ settings: Settings }>("PATCH", "/settings", update)).settings,
};
