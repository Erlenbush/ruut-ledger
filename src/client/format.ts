import { splitCopper } from "../shared/money";

export function ago(ts: number | null | undefined, now = Date.now() / 1000): string {
  if (!ts) return "never";
  const s = Math.max(0, Math.floor(now - ts));
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400 * 2) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function dateTime(ts: number): string {
  return new Date(ts * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function shortDate(ts: number): string {
  return new Date(ts * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Compact money for axes/tooltips: 12g 34s / 56s 7c / 9c. */
export function moneyShort(c: number): string {
  const { gold, silver, copper, negative } = splitCopper(Math.round(c));
  const sign = negative ? "-" : "";
  if (gold) return `${sign}${gold.toLocaleString()}g${silver ? ` ${silver}s` : ""}`;
  if (silver) return `${sign}${silver}s${copper ? ` ${copper}c` : ""}`;
  return `${sign}${copper}c`;
}

export const SLOT_LABEL: Record<string, string> = {
  HEAD: "Head", NECK: "Neck", SHOULDER: "Shoulder", BACK: "Back", CHEST: "Chest", SHIRT: "Shirt", TABARD: "Tabard",
  WRIST: "Wrist", HANDS: "Hands", WAIST: "Waist", LEGS: "Legs", FEET: "Feet", FINGER_1: "Ring", FINGER_2: "Ring",
  TRINKET_1: "Trinket", TRINKET_2: "Trinket", MAIN_HAND: "Main hand", OFF_HAND: "Off hand", RANGED: "Ranged",
};
