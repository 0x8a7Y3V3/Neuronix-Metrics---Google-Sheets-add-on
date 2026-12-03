import type { DatasetId } from "./types";

export interface DatasetDef {
  id: DatasetId;
  label: string;
  /** Last path segment after /companies/{ticker}/ */
  segment: string;
  /** API units one call costs, or null when the price is not known yet */
  unitsPerTicker: number | null;
  /** How long a result may be reused from the per-user cache */
  ttlSeconds: number;
}

const SIX_HOURS = 6 * 60 * 60; // the longest the cache service keeps a value

export const DATASETS: readonly DatasetDef[] = [
  { id: "ratios", label: "Ratios", segment: "ratios", unitsPerTicker: 2, ttlSeconds: SIX_HOURS },
  { id: "financials", label: "Financials", segment: "financials", unitsPerTicker: 3, ttlSeconds: SIX_HOURS },
  { id: "score", label: "Score", segment: "score", unitsPerTicker: 8, ttlSeconds: SIX_HOURS },
  { id: "valuation", label: "Valuation", segment: "valuation", unitsPerTicker: null, ttlSeconds: SIX_HOURS },
  { id: "forecast", label: "Forecast", segment: "forecast", unitsPerTicker: null, ttlSeconds: SIX_HOURS },
];

export function getDataset(id: string): DatasetDef {
  const found = DATASETS.find((d) => d.id === id);
  if (!found) throw new Error(`Unknown dataset: ${id}`);
  return found;
}
