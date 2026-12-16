/**
 * Design tokens. Dark parchment-and-gold theme (docs/brief.md "Design").
 * Placeholder values until the Claude Design screens exist — replace them
 * there, and never hardcode hex values in components.
 */
export const T = {
  bg: "#14110d",
  surface: "#1f1a13",
  border: "#3a2f1f",
  text: "#ece3cf",
  textMuted: "#a99b80",
  gold: "#d4af37",
  danger: "#d0604a",
  ok: "#7fae6a",
} as const;

/** Item quality colors: use ONLY for item names. */
export const QUALITY = {
  POOR: "#9d9d9d",
  COMMON: "#ffffff",
  UNCOMMON: "#1eff00",
  RARE: "#0070dd",
  EPIC: "#a335ee",
  LEGENDARY: "#ff8000",
} as const;
