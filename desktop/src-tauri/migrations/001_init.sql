PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS parties (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  contact_person TEXT,
  phone TEXT,
  email TEXT,
  gst_no TEXT,
  pan_no TEXT,
  address TEXT,
  branch_division TEXT
);

CREATE TABLE IF NOT EXISTS item_catalog (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  hsn_sac TEXT NOT NULL DEFAULT '998717',
  category TEXT NOT NULL DEFAULT 'REPAIR',
  default_rate_paise INTEGER NOT NULL DEFAULT 0,
  grade TEXT,
  usage_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS challans (
  id INTEGER PRIMARY KEY,
  challan_no TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('INWARD', 'OUTWARD')),
  date TEXT NOT NULL,
  gate_pass_no TEXT,
  department TEXT,
  doc_type TEXT NOT NULL,
  party_id INTEGER NOT NULL REFERENCES parties(id),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'PARTIAL', 'RETURNED')),
  reference_challan_id INTEGER,
  po_no TEXT,
  wo_no TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS challans_dir_no ON challans(direction, challan_no);

CREATE TABLE IF NOT EXISTS challan_lines (
  id INTEGER PRIMARY KEY,
  challan_id INTEGER NOT NULL REFERENCES challans(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES item_catalog(id),
  description TEXT NOT NULL,
  ident_no TEXT,
  grade TEXT,
  qty_milli INTEGER NOT NULL,
  bal_qty_milli INTEGER NOT NULL,
  rate_paise INTEGER NOT NULL,
  hsn_sac TEXT,
  category TEXT,
  ref_line_id INTEGER,
  ref_gate_pass_no TEXT
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY,
  invoice_no TEXT NOT NULL UNIQUE,
  date TEXT NOT NULL,
  party_id INTEGER REFERENCES parties(id),
  taxable_paise INTEGER NOT NULL,
  gst_rate_bp INTEGER NOT NULL DEFAULT 1800,
  tax_paise INTEGER NOT NULL,
  grand_paise INTEGER NOT NULL,
  payment_status TEXT NOT NULL DEFAULT 'PENDING',
  payment_date TEXT
);

CREATE TABLE IF NOT EXISTS invoice_challans (
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  challan_id INTEGER NOT NULL REFERENCES challans(id) ON DELETE CASCADE,
  PRIMARY KEY (invoice_id, challan_id)
);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  challan_line_id INTEGER,
  description TEXT NOT NULL,
  hsn_sac TEXT,
  category TEXT,
  qty_milli INTEGER NOT NULL,
  rate_paise INTEGER NOT NULL,
  taxable_paise INTEGER NOT NULL,
  ident_no TEXT,
  grade TEXT,
  gate_pass_no TEXT,
  challan_no TEXT
);

CREATE TABLE IF NOT EXISTS shop_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  legal_name TEXT NOT NULL,
  tagline TEXT,
  address TEXT,
  gstin TEXT,
  msme TEXT,
  phone TEXT,
  email TEXT,
  website TEXT,
  bank_name TEXT,
  account_no TEXT,
  ifsc TEXT,
  upi_id TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  theme TEXT NOT NULL DEFAULT 'system',
  operator_pin_hash TEXT,
  owner_pin_hash TEXT,
  seed_stamp TEXT
);

CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

INSERT OR IGNORE INTO shop_profile (
  id, legal_name, tagline, address, gstin, msme, phone, email, website,
  bank_name, account_no, ifsc, upi_id
) VALUES (
  1,
  'VISHWAKARMA ENGINEERS',
  'Industrial Fabrication & Engineering Works',
  'Plot No 286/3, SOLSUMBA, GANGADEVI ROAD, UMBERGAON, GUJARAT-396165',
  '24PGKPS8978G1Z7',
  'GJ-25-0057860',
  '8140184959 / 7990218025',
  'Vengineers1992@gmail.com',
  'vengineers.in',
  'ICICI BANK (UMBERGAON BRANCH)',
  '139705500743',
  'ICIC0001397',
  '139705500743@ICIC0001397.ifsc.npci'
);

INSERT OR IGNORE INTO settings (id, theme, seed_stamp) VALUES (1, 'system', '');
