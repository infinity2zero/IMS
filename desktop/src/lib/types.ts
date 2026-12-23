export type Direction = "INWARD" | "OUTWARD";
export type JobStatus = "OPEN" | "PARTIAL" | "RETURNED";
export type PayStatus = "PAID" | "PENDING" | "PARTIAL";
export type ThemeChoice = "light" | "dark" | "system";
export type TaxMode = "AUTO" | "IGST" | "CGST_SGST";
export type ChallanStatusFilter = "" | "OPEN" | "PARTIAL" | "RETURNED" | "BILL";

export interface Party {
  id: number;
  name: string;
  contact_person: string;
  phone: string;
  email: string;
  gst_no: string;
  pan_no: string;
  address: string;
  branch_division: string;
}

export interface CatalogItem {
  id: number;
  name: string;
  hsn_sac: string;
  category: string;
  default_rate_paise: number;
  grade: string;
  usage_count: number;
}

export interface ChallanLine {
  id: number;
  challan_id: number;
  item_id: number | null;
  description: string;
  ident_no: string;
  grade: string;
  qty_milli: number;
  bal_qty_milli: number;
  rate_paise: number;
  hsn_sac: string;
  category: string;
  ref_line_id: number | null;
  ref_gate_pass_no: string;
}

export interface Challan {
  id: number;
  challan_no: string;
  direction: Direction;
  date: string;
  gate_pass_no: string;
  department: string;
  doc_type: string;
  party_id: number;
  party_name?: string;
  gst_no?: string;
  pan_no?: string;
  address?: string;
  branch_division?: string;
  status: JobStatus;
  reference_challan_id: number | null;
  po_no: string;
  wo_no: string;
  qty_milli?: number;
  bal_qty_milli?: number;
  items?: string;
  billed?: number;
}

export interface Invoice {
  id: number;
  invoice_no: string;
  date: string;
  party_id: number | null;
  party_name?: string;
  gst_no?: string;
  address?: string;
  taxable_paise: number;
  gst_rate_bp: number;
  tax_paise: number;
  grand_paise: number;
  payment_status: PayStatus | string;
  payment_date: string | null;
  received_paise?: number;
}

export interface InvoicePayment {
  id: number;
  invoice_id: number;
  amount_paise: number;
  paid_on: string;
}

export interface InvoiceLine {
  id: number;
  invoice_id: number;
  challan_line_id: number | null;
  description: string;
  hsn_sac: string;
  category: string;
  qty_milli: number;
  rate_paise: number;
  taxable_paise: number;
  ident_no: string;
  grade: string;
  gate_pass_no: string;
  challan_no: string;
}

export interface ShopProfile {
  id: number;
  legal_name: string;
  tagline: string;
  address: string;
  gstin: string;
  msme: string;
  phone: string;
  email: string;
  website: string;
  bank_name: string;
  account_no: string;
  ifsc: string;
  upi_id: string;
  gst_state: string;
  default_gst_rate_bp: number;
}

export interface SettingsRow {
  id: number;
  theme: ThemeChoice;
  operator_pin_hash: string | null;
  owner_pin_hash: string | null;
  seed_stamp: string;
  onboarded: number;
}

export interface DashboardStats {
  parties: number;
  challans: number;
  invoices: number;
  items: number;
  open_jobs: number;
  unpaid_count: number;
  ready_to_bill: number;
  pending_paise: number;
  billed_paise: number;
  paid_paise: number;
}

export interface MonthBar {
  ym: string;
  total_paise: number;
  n: number;
}

export interface MonthMoney {
  billed_paise: number;
  paid_paise: number;
  pending_paise: number;
}

export interface WaitingChallan {
  id: number;
  challan_no: string;
  party_name: string;
  date: string;
  status: JobStatus;
  bal_qty_milli: number;
}
