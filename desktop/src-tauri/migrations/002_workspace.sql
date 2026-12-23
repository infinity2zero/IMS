CREATE TABLE IF NOT EXISTS document_types (
  id INTEGER PRIMARY KEY,
  direction TEXT NOT NULL CHECK (direction IN ('INWARD', 'OUTWARD')),
  name TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(name)) BETWEEN 1 AND 80),
  UNIQUE (direction, name)
);

WITH defaults(direction, name) AS (
  VALUES ('INWARD', 'RECEIVED FOR REPAIR'),
    ('OUTWARD', 'RETURNED AFTER REPAIR'),
    ('OUTWARD', 'NEW ITEM'),
    ('OUTWARD', 'MATERIAL OUTWARD'),
    ('OUTWARD', 'GIVEN FOR REPAIR'),
    ('OUTWARD', 'INHOUSE'),
    ('OUTWARD', 'PURCHASE ORDER')
)
INSERT OR IGNORE INTO document_types (direction, name)
SELECT direction, name FROM defaults WHERE NOT EXISTS (SELECT 1 FROM document_types);

INSERT OR IGNORE INTO document_types (direction, name)
SELECT DISTINCT direction, trim(doc_type) FROM challans WHERE length(trim(doc_type)) BETWEEN 1 AND 80;

CREATE INDEX IF NOT EXISTS challan_lines_challan ON challan_lines(challan_id);
CREATE INDEX IF NOT EXISTS challan_lines_ref ON challan_lines(ref_line_id);
CREATE INDEX IF NOT EXISTS challans_reference ON challans(reference_challan_id);
CREATE INDEX IF NOT EXISTS invoice_lines_challan_line ON invoice_lines(challan_line_id);

CREATE TABLE IF NOT EXISTS invoice_payments (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  paid_on TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS invoice_payments_invoice ON invoice_payments(invoice_id);

INSERT INTO invoice_payments (invoice_id, amount_paise, paid_on)
SELECT i.id, i.grand_paise, COALESCE(NULLIF(i.payment_date, ''), i.date)
FROM invoices i
WHERE i.payment_status = 'PAID'
  AND i.grand_paise > 0
  AND NOT EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = i.id);

-- A renamed label follows the records that use it, without changing their identifiers.
CREATE TRIGGER IF NOT EXISTS document_type_rename
AFTER UPDATE OF name ON document_types
WHEN OLD.name IS NOT NEW.name
BEGIN
  UPDATE challans SET doc_type = NEW.name
  WHERE direction = OLD.direction AND trim(doc_type) = OLD.name COLLATE NOCASE;
END;
