import { useSyncExternalStore, useMemo } from "react";
import { useAuth } from "./auth";

const event = "samrat-preference";
const subscribe = (fn: () => void) => {
  window.addEventListener(event,fn);
  window.addEventListener("storage",fn);
  return () => { window.removeEventListener(event,fn); window.removeEventListener("storage",fn); };
};
const fallback = new Map<string,string>();
export function usePreference<T>(key: string, initial: T): [T, (next: T) => void] {
  const { user } = useAuth();
  const name = "samrat-" + user?.id + "-" + key;
  const raw = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(name); } catch { return fallback.get(name) ?? null; }
  }, () => null);
  const value = useMemo(() => {
    try { if (raw) return JSON.parse(raw) as T; } catch { /* Ignore a damaged preference. */ }
    return initial;
  }, [initial,raw]);
  return [value, next => {
    const encoded = JSON.stringify(next);
    try { localStorage.setItem(name,encoded); } catch { fallback.set(name,encoded); }
    window.dispatchEvent(new Event(event));
  }];
}

type Shelf = { recent: number[]; searched: number[]; visits: Record<number,number>; pinned: number[]; compare: number[] };
const empty: Shelf = { recent: [], searched: [], visits: {}, pinned: [], compare: [] };
const first = (ids: number[], id: number) => [id, ...ids.filter(n => n !== id)].slice(0,12);
export function useShelf() {
  const [shelf,save] = usePreference("shelf",empty);
  function visit(id: number, searched = false) {
    const visits = { ...shelf.visits, [id]: (shelf.visits[id] ?? 0) + 1 };
    save({ ...shelf, visits: Object.fromEntries(Object.entries(visits).sort((a,b)=>b[1]-a[1]).slice(0,100)),
      recent:first(shelf.recent,id), searched: searched ? first(shelf.searched,id) : shelf.searched });
  }
  function toggle(key: "pinned" | "compare", id: number) {
    const list = shelf[key];
    if (!list.includes(id) && list.length >= (key === "compare" ? 3 : 30)) return;
    save({ ...shelf, [key]: list.includes(id) ? list.filter(n => n !== id) : [...list,id] });
  }
  const frequent = Object.keys(shelf.visits).map(Number).sort((a,b)=>shelf.visits[b]-shelf.visits[a]).slice(0,12);
  return { ...shelf, frequent, visit, toggle, clearComparison: () => save({ ...shelf, compare: [] }) };
}
