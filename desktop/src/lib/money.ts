const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const inrCompact = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

export function rupees(paise: number, compact = false): string {
  const value = (paise || 0) / 100;
  if (compact && Number.isInteger(value)) return inrCompact.format(value);
  return inr.format(value);
}

export function qty(milli: number): string {
  const value = (milli || 0) / 1000;
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(value);
}

export function rate(paise: number): string {
  return rupees(paise, false);
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const TEENS = [
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function underHundred(n: number): string {
  if (n < 10) return ONES[n];
  if (n < 20) return TEENS[n - 10];
  const ten = Math.floor(n / 10);
  const one = n % 10;
  return `${TENS[ten]}${one ? " " + ONES[one] : ""}`.trim();
}

function underThousand(n: number): string {
  const hundred = Math.floor(n / 100);
  const rest = n % 100;
  const head = hundred ? `${ONES[hundred]} Hundred` : "";
  const tail = rest ? underHundred(rest) : "";
  return `${head}${head && tail ? " " : ""}${tail}`.trim();
}

function spell(n: number): string {
  if (n === 0) return "Zero";
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  const parts: string[] = [];
  if (crore) parts.push(`${underThousand(crore)} Crore`);
  if (lakh) parts.push(`${underHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${underHundred(thousand)} Thousand`);
  if (rest) parts.push(underThousand(rest));
  return parts.join(" ");
}

export function inrWords(paise: number): string {
  const safe = Math.round(paise || 0);
  const rupeePart = Math.floor(Math.abs(safe) / 100);
  const paisePart = Math.abs(safe) % 100;
  const rupeeWords = `${spell(rupeePart)} Rupee${rupeePart === 1 ? "" : "s"}`;
  if (!paisePart) return `${rupeeWords} Only`;
  return `${rupeeWords} and ${spell(paisePart)} Paise Only`;
}

export function prettyDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  if (!y || !m || !d) return iso;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${Number(d)} ${months[Number(m) - 1]} ${y}`;
}

export function monthLabel(ym: string): string {
  const [y, m] = ym.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[Number(m) - 1]} ${y.slice(2)}`;
}
