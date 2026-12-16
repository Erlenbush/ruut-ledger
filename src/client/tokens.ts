/**
 * Design tokens. Dark parchment-and-gold theme (docs/brief.md "Design").
 * Surface/text colors live as CSS variables in styles.css; these are the
 * values TypeScript needs (charts, item quality). Never hardcode hex in components.
 */

/** Chart series, validated as a pair on the dark surface #1f1a13 (dataviz validator: all checks PASS). */
export const SERIES = {
  primary: "#d28e05", // amber: p10 / single-series sparklines
  secondary: "#338ced", // blue: min buyout
} as const;

/**
 * Item quality colors: ONLY for item names. Canonical WoW hues, with rare and
 * epic lifted for >= 4.5:1 contrast on the dark parchment surface.
 */
export const QUALITY: Record<string, string> = {
  POOR: "#9d9d9d",
  COMMON: "#f2ede2",
  UNCOMMON: "#1eff00",
  RARE: "#3d9bff",
  EPIC: "#b779ff",
  LEGENDARY: "#ff8000",
  ARTIFACT: "#e6cc80",
  HEIRLOOM: "#00ccff",
};
