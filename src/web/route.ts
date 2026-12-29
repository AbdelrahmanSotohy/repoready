import { useMemo, useSyncExternalStore } from "react";

export const PAGES = [
  { id: "overview", label: "Overview" },
  { id: "findings", label: "Findings" },
  { id: "inventory", label: "Inventory" },
  { id: "checklist", label: "Publish checklist" },
  { id: "export", label: "Export" },
] as const;
export type PageId = (typeof PAGES)[number]["id"];

const subscribe = (notify: () => void): (() => void) => {
  addEventListener("hashchange", notify);
  return () => { removeEventListener("hashchange", notify); };
};

/** The page and its filters live in the address, so back, forward and reload work. */
export function useRoute(): { page: PageId; params: URLSearchParams; home: boolean } {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  return useMemo(() => {
    const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
    const page = PAGES.find((entry) => entry.id === path)?.id ?? "overview";
    return { page, params: new URLSearchParams(query), home: path === "" };
  }, [hash]);
}

export function href(page: PageId, params: Record<string, string> = {}): string {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== "")).toString();
  return `#/${page}${query ? `?${query}` : ""}`;
}

/** Changes filters without adding a history entry for every keystroke. */
export function replaceParams(page: PageId, params: Record<string, string>): void {
  history.replaceState(null, "", href(page, params));
  dispatchEvent(new HashChangeEvent("hashchange"));
}
