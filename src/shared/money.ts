/** All money is stored as integer copper; 1g = 100s = 10,000c. */
export const COPPER_PER_SILVER = 100;
export const COPPER_PER_GOLD = 10_000;

export interface Coins {
  gold: number;
  silver: number;
  copper: number;
  negative: boolean;
}

export function splitCopper(total: number): Coins {
  if (!Number.isSafeInteger(total)) throw new RangeError(`not an integer copper value: ${total}`);
  const negative = total < 0;
  const abs = Math.abs(total);
  return {
    gold: Math.floor(abs / COPPER_PER_GOLD),
    silver: Math.floor((abs % COPPER_PER_GOLD) / COPPER_PER_SILVER),
    copper: abs % COPPER_PER_SILVER,
    negative,
  };
}

/** "12g 3s 4c"; omits leading zero denominations; "0c" for zero. */
export function formatCopper(total: number): string {
  const { gold, silver, copper, negative } = splitCopper(total);
  const parts: string[] = [];
  if (gold) parts.push(`${gold.toLocaleString("en-US")}g`);
  if (silver || (gold && copper)) parts.push(`${silver}s`);
  if (copper || parts.length === 0) parts.push(`${copper}c`);
  return (negative ? "-" : "") + parts.join(" ");
}
