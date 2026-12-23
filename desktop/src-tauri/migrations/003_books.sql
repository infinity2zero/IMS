CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  category TEXT NOT NULL CHECK (length(trim(category)) BETWEEN 1 AND 80),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  description TEXT NOT NULL DEFAULT '',
  payment_mode TEXT NOT NULL DEFAULT 'Cash',
  vendor_name TEXT NOT NULL DEFAULT '',
  reference_no TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS extra_incomes (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  source_category TEXT NOT NULL CHECK (length(trim(source_category)) BETWEEN 1 AND 80),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  description TEXT NOT NULL DEFAULT '',
  payment_mode TEXT NOT NULL DEFAULT 'Cash',
  payer_name TEXT NOT NULL DEFAULT '',
  reference_no TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS work_enquiries (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  party_name TEXT NOT NULL CHECK (length(trim(party_name)) BETWEEN 1 AND 120),
  phone TEXT NOT NULL DEFAULT '',
  work_description TEXT NOT NULL CHECK (length(trim(work_description)) BETWEEN 1 AND 500),
  deal_paise INTEGER NOT NULL DEFAULT 0 CHECK (deal_paise >= 0),
  advance_paise INTEGER NOT NULL DEFAULT 0 CHECK (advance_paise >= 0),
  remaining_paise INTEGER NOT NULL DEFAULT 0 CHECK (remaining_paise >= 0),
  closing_status TEXT NOT NULL DEFAULT 'ENQUIRY_RECEIVED'
    CHECK (closing_status IN ('ENQUIRY_RECEIVED','QUOTATION_SENT','DEAL_CLOSED','IN_PROGRESS','COMPLETED','LOST_CANCELLED')),
  expected_closing_date TEXT NOT NULL DEFAULT '',
  follow_up_notes TEXT NOT NULL DEFAULT '',
  payment_mode TEXT NOT NULL DEFAULT 'Cash',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (advance_paise <= deal_paise),
  CHECK (remaining_paise = deal_paise - advance_paise)
);

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  designation TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  hourly_rate_paise INTEGER NOT NULL DEFAULT 0 CHECK (hourly_rate_paise >= 0),
  shift_minutes INTEGER NOT NULL DEFAULT 480 CHECK (shift_minutes BETWEEN 1 AND 1440),
  joining_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PRESENT','HALF_DAY','OVERTIME','ABSENT','LEAVE')),
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 0 AND 1440),
  wage_paise INTEGER NOT NULL CHECK (wage_paise >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (employee_id, date)
);

CREATE INDEX IF NOT EXISTS expenses_date ON expenses(date);
CREATE INDEX IF NOT EXISTS extra_incomes_date ON extra_incomes(date);
CREATE INDEX IF NOT EXISTS work_enquiries_date ON work_enquiries(date);
CREATE INDEX IF NOT EXISTS attendance_date ON attendance(date);
