/** Response types shared by the Worker API and the React client. */
import type { RecipeProfit } from "./profit";

export interface Point {
  ts: number;
  v: number;
}

export interface CharacterListItem {
  id: number;
  slug: string;
  name: string;
  surname: string | null;
  class: string | null;
  race: string | null;
  faction: string;
  level: number | null;
  updated_at: number;
}

export interface ItemMeta {
  item_id: number;
  name: string | null;
  quality: string | null;
  icon: string | null;
  item_level: number | null;
  /** Blizzard inventory type, e.g. HEAD or NON_EQUIP. */
  inventory_type: string | null;
  api_status: string;
}

export interface GearSlot extends ItemMeta {
  slot: string;
  enchant: string | null;
  valid_from: number;
}

export interface RepRow {
  faction_id: number;
  faction_name: string;
  standing: string;
  tier: number;
  value: number;
  max: number;
  raw: number;
  ts: number;
  series: Point[];
}

export interface ProfRow {
  profession_id: number;
  name: string;
  kind: string;
  skill: number;
  max_skill: number;
  ts: number;
  series: Point[];
  recipes: number;
}

export interface CharacterDetail {
  character: CharacterListItem;
  experience: number | null;
  levelSeries: Point[];
  gear: GearSlot[];
  gearChanges: (GearSlot & { valid_to: number | null })[];
  reputations: RepRow[];
  professions: ProfRow[];
  recentQuests: { quest_id: number; name: string | null; first_seen_ts: number }[];
  questCount: number;
  gold: { copper: number; ts: number } | null;
  goldSeries: Point[];
  lastPolled: number | null;
  lastChanged: number | null;
}

export interface HouseInfo {
  house_id: number;
  name: string;
  faction: string | null;
  latest_hour: number | null;
  items_priced: number;
  units: number;
}

export interface PriceRow {
  house_id: number;
  hour: number;
  min_buyout: number | null;
  p10: number | null;
  median: number | null;
  quantity: number;
}

export interface ItemDetail extends ItemMeta {
  latest: PriceRow[];
  history: PriceRow[];
}

export interface WatchRow extends ItemMeta {
  rule: "below" | "above" | "track";
  price: number;
  created_at: number;
  last_alert_ts: number | null;
  current: PriceRow | null;
}

export interface ProfitResponse {
  house: number | null;
  hour: number | null;
  ahCutBps: number;
  rows: (RecipeProfit & { craftedName: string | null; craftedQuality: string | null; profession: string | null })[];
  names: Record<number, string>;
}

export interface InventoryRow extends ItemMeta {
  container: "bags" | "bank";
  count: number;
  /** Per unit, copper: AH p10 after the AH cut, or the vendor sell price, whichever is higher. */
  unit_value: number | null;
  value_source: "ah" | "vendor" | null;
}

export interface InventoryResponse {
  house: number | null;
  hour: number | null;
  ahCutBps: number;
  snapshots: { bags: number | null; bank: number | null };
  rows: InventoryRow[];
  totals: { bags: number; bank: number; unpriced: number };
}

export interface PushStatus {
  /** VAPID public key (base64url), or null if the server has no VAPID keys yet. */
  publicKey: string | null;
  devices: number;
}

export interface AlertRow {
  item_id: number;
  name: string | null;
  rule: "below" | "above";
  price: number;
  house_id: number;
  ts: number;
  sent: number;
}
