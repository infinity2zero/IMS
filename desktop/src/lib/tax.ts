import type { TaxMode } from "./types";

const ADDRESS_STATES: [string, RegExp][] = [
  ["03", /\bpunjab\b/i], ["06", /\bharyana\b/i], ["07", /\bdelhi\b/i],
  ["08", /\brajasthan\b/i], ["09", /\b(uttar pradesh|u\.p)\b/i], ["10", /\bbihar\b/i],
  ["19", /\b(west bengal|bengal)\b/i], ["23", /\b(madhya pradesh|m\.p)\b/i],
  ["24", /\b(gujarat|umbergaon|vapi|valsad)\b/i],
  ["26", /\b(dadra|daman|silvassa|diu)\b/i],
  ["27", /\b(maharashtra|mumbai|taloja|thane|pune|palghar)\b/i],
  ["29", /\bkarnataka\b/i], ["32", /\bkerala\b/i], ["33", /\btamil nadu\b/i],
  ["36", /\btelangana\b/i], ["37", /\bandhra\b/i],
];

export function isIntraState(gstin: string, address: string, mode: TaxMode = "AUTO", shopState = "24"): boolean {
  if (mode === "IGST") return false;
  if (mode === "CGST_SGST") return true;
  const normalize = (code: string) => code === "25" ? "26" : code;
  const match = gstin.trim().match(/^\d{2}/);
  const destination = match?.[0] ?? ADDRESS_STATES.find(([, pattern]) => pattern.test(address))?.[0];
  return !destination || normalize(destination) === normalize(shopState);
}

export interface TaxSplit {
  intra: boolean;
  rate: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  grandPaise: number;
}

/** Stored header tax is preferred when it is already booked. */
export function splitTax(
  taxablePaise: number,
  intra: boolean,
  rate = 18,
  bookedTaxPaise?: number,
): TaxSplit {
  const taxPaise =
    bookedTaxPaise == null ? Math.round((taxablePaise * rate) / 100) : bookedTaxPaise;
  if (intra) {
    const cgstPaise = Math.round(taxPaise / 2);
    const sgstPaise = taxPaise - cgstPaise;
    return {
      intra,
      rate,
      taxablePaise,
      cgstPaise,
      sgstPaise,
      igstPaise: 0,
      taxPaise,
      grandPaise: taxablePaise + taxPaise,
    };
  }
  return {
    intra,
    rate,
    taxablePaise,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: taxPaise,
    taxPaise,
    grandPaise: taxablePaise + taxPaise,
  };
}
