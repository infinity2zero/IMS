import { invoke } from "@tauri-apps/api/core";
import { closeDb, run, selectAll, selectOne } from "./db";
import type {
  CatalogItem,
  Challan,
  ChallanLine,
  ChallanStatusFilter,
  DashboardStats,
  Direction,
  Invoice,
  InvoiceLine,
  InvoicePayment,
  MonthBar,
  MonthMoney,
  Party,
  SettingsRow,
  ShopProfile,
  WaitingChallan,
} from "./types";

const LIKE = (q: string) => `%${q.replaceAll("%", "")}%`;

export async function loadSettings(): Promise<SettingsRow> {
  const row = await selectOne<SettingsRow>("SELECT * FROM settings WHERE id = 1");
  if (row) return row;
  await run("INSERT INTO settings (id, theme, seed_stamp) VALUES (1, 'system', '')");
  return (await selectOne<SettingsRow>("SELECT * FROM settings WHERE id = 1"))!;
}

export async function saveTheme(theme: string) {
  await run("UPDATE settings SET theme = $1 WHERE id = 1", [theme]);
}

export async function savePins(operatorHash: string, ownerHash: string) {
  await run(
    "UPDATE settings SET operator_pin_hash = $1, owner_pin_hash = $2 WHERE id = 1",
    [operatorHash, ownerHash],
  );
}

export async function clearPins() {
  await run("UPDATE settings SET operator_pin_hash = NULL, owner_pin_hash = NULL WHERE id = 1");
}

export async function loadStats(): Promise<DashboardStats> {
  return (await selectOne<DashboardStats>(`
    SELECT
      (SELECT COUNT(*) FROM parties) AS parties,
      (SELECT COUNT(*) FROM challans) AS challans,
      (SELECT COUNT(*) FROM invoices) AS invoices,
      (SELECT COUNT(*) FROM item_catalog) AS items,
      (SELECT COUNT(*) FROM challans WHERE direction = 'INWARD' AND status != 'RETURNED') AS open_jobs,
      (SELECT COUNT(*) FROM invoices WHERE payment_status != 'PAID') AS unpaid_count,
      (SELECT COUNT(*) FROM challans c WHERE c.direction = 'INWARD' AND c.status = 'RETURNED'
        AND NOT EXISTS (SELECT 1 FROM invoice_challans ic WHERE ic.challan_id = c.id)) AS ready_to_bill,
      (SELECT COALESCE(SUM(i.grand_paise - COALESCE((SELECT SUM(amount_paise) FROM invoice_payments p WHERE p.invoice_id = i.id), 0)), 0)
        FROM invoices i WHERE i.payment_status != 'PAID') AS pending_paise,
      (SELECT COALESCE(SUM(grand_paise), 0) FROM invoices) AS billed_paise,
      (SELECT COALESCE(SUM(amount_paise), 0) FROM invoice_payments) AS paid_paise
  `))!;
}

export async function loadMonths(): Promise<MonthBar[]> {
  const rows = await selectAll<MonthBar>(`
    SELECT substr(date, 1, 7) AS ym,
           SUM(grand_paise) AS total_paise,
           COUNT(*) AS n
    FROM invoices
    GROUP BY ym
    ORDER BY ym
  `);
  return rows.slice(-8);
}

export async function loadMonthMoney(month: string): Promise<MonthMoney> {
  return (await selectOne<MonthMoney>(`
    SELECT COALESCE(SUM(i.grand_paise), 0) AS billed_paise,
           COALESCE((SELECT SUM(p.amount_paise) FROM invoice_payments p JOIN invoices b ON b.id = p.invoice_id WHERE substr(b.date, 1, 7) = $1), 0) AS paid_paise,
           COALESCE(SUM(CASE WHEN i.payment_status = 'PAID' THEN 0 ELSE i.grand_paise - COALESCE((SELECT SUM(amount_paise) FROM invoice_payments p WHERE p.invoice_id = i.id), 0) END), 0) AS pending_paise
    FROM invoices i
    WHERE substr(i.date, 1, 7) = $1
  `, [month]))!;
}

export async function loadWaitingChallans(): Promise<WaitingChallan[]> {
  return selectAll<WaitingChallan>(`
    SELECT c.id, c.challan_no, p.name AS party_name, c.date, c.status,
           COALESCE((SELECT SUM(bal_qty_milli) FROM challan_lines l WHERE l.challan_id = c.id), 0) AS bal_qty_milli
    FROM challans c
    JOIN parties p ON p.id = c.party_id
    WHERE c.direction = 'INWARD' AND c.status IN ('OPEN', 'PARTIAL')
    ORDER BY c.date ASC, c.id ASC
  `);
}

export async function loadChallans(dir: string, status: ChallanStatusFilter, q: string): Promise<Challan[]> {
  return selectAll<Challan>(
    `
    SELECT c.*, p.name AS party_name,
      COALESCE((SELECT SUM(qty_milli) FROM challan_lines l WHERE l.challan_id = c.id), 0) AS qty_milli,
      COALESCE((SELECT SUM(bal_qty_milli) FROM challan_lines l WHERE l.challan_id = c.id), 0) AS bal_qty_milli,
      COALESCE((SELECT GROUP_CONCAT(description, ' · ') FROM challan_lines l WHERE l.challan_id = c.id), '') AS items,
      EXISTS(SELECT 1 FROM invoice_challans ic WHERE ic.challan_id = c.id) AS billed
    FROM challans c
    JOIN parties p ON p.id = c.party_id
    WHERE ($1 = '' OR c.direction = $1)
      AND (
        $2 = ''
        OR ($2 = 'OPEN' AND c.status = 'OPEN')
        OR ($2 = 'PARTIAL' AND c.status = 'PARTIAL')
        OR ($2 = 'RETURNED' AND c.status = 'RETURNED')
        OR ($2 = 'BILL' AND c.direction = 'INWARD' AND c.status = 'RETURNED'
            AND NOT EXISTS (SELECT 1 FROM invoice_challans ic WHERE ic.challan_id = c.id))
      )
      AND ($3 = '' OR p.name LIKE $4 OR c.challan_no LIKE $4 OR c.gate_pass_no LIKE $4 OR c.doc_type LIKE $4)
    ORDER BY c.date DESC, CAST(c.challan_no AS INTEGER) DESC
  `,
    [dir, status, q, LIKE(q)],
  );
}

export async function loadChallan(id: number): Promise<Challan | null> {
  return selectOne<Challan>(
    `SELECT c.*, p.name AS party_name, coalesce(p.gst_no,'') AS gst_no, coalesce(p.pan_no,'') AS pan_no,
            coalesce(p.address,'') AS address, coalesce(p.branch_division,'') AS branch_division
     FROM challans c JOIN parties p ON p.id = c.party_id WHERE c.id = $1`,
    [id],
  );
}

export async function loadChallanInvoice(challanId: number): Promise<{ id: number; invoice_no: string } | null> {
  return selectOne(
    `SELECT i.id, i.invoice_no FROM invoices i
     JOIN invoice_challans ic ON ic.invoice_id = i.id
     WHERE ic.challan_id = $1
     ORDER BY i.date DESC, CAST(i.invoice_no AS INTEGER) DESC
     LIMIT 1`,
    [challanId],
  );
}

export interface LedgerRow {
  id: number;
  challan_no: string;
  date: string;
  gate_pass_no: string;
  party_name: string;
  returns_text: string;
  invoice_id: number | null;
  invoice_no: string;
}

export async function loadLedger(): Promise<LedgerRow[]> {
  return selectAll<LedgerRow>(`
    SELECT c.id, c.challan_no, c.date, coalesce(c.gate_pass_no,'') AS gate_pass_no, p.name AS party_name,
      coalesce((
        SELECT group_concat(r.challan_no, ', ')
        FROM challans r
        WHERE r.direction = 'OUTWARD' AND (
          r.reference_challan_id = c.id
          OR r.id IN (
            SELECT ol.challan_id FROM challan_lines ol
            JOIN challan_lines il ON il.id = ol.ref_line_id
            WHERE il.challan_id = c.id
          )
        )
      ), '') AS returns_text,
      (
        SELECT i.id FROM invoices i
        JOIN invoice_challans ic ON ic.invoice_id = i.id
        WHERE ic.challan_id = c.id
        ORDER BY i.date DESC, CAST(i.invoice_no AS INTEGER) DESC
        LIMIT 1
      ) AS invoice_id,
      coalesce((
        SELECT i.invoice_no FROM invoices i
        JOIN invoice_challans ic ON ic.invoice_id = i.id
        WHERE ic.challan_id = c.id
        ORDER BY i.date DESC, CAST(i.invoice_no AS INTEGER) DESC
        LIMIT 1
      ), '') AS invoice_no
    FROM challans c
    JOIN parties p ON p.id = c.party_id
    WHERE c.direction = 'INWARD' AND c.status = 'RETURNED'
    ORDER BY c.date DESC, CAST(c.challan_no AS INTEGER) DESC, c.id DESC
  `);
}

export interface RegisterLine {
  direction: string;
  challan_no: string;
  date: string;
  gate_pass_no: string;
  po_no: string;
  wo_no: string;
  party_name: string;
  doc_type: string;
  status: string;
  description: string;
  ident_no: string;
  grade: string;
  qty_milli: number;
  bal_qty_milli: number;
  rate_paise: number;
}

export async function loadChallanRegister(dir: string, status: ChallanStatusFilter): Promise<RegisterLine[]> {
  return selectAll<RegisterLine>(
    `
    SELECT c.direction, c.challan_no, c.date,
      coalesce(c.gate_pass_no,'') AS gate_pass_no,
      coalesce(c.po_no,'') AS po_no,
      coalesce(c.wo_no,'') AS wo_no,
      p.name AS party_name, c.doc_type, c.status,
      l.description, coalesce(l.ident_no,'') AS ident_no, coalesce(l.grade,'') AS grade,
      l.qty_milli, l.bal_qty_milli, l.rate_paise
    FROM challans c
    JOIN parties p ON p.id = c.party_id
    JOIN challan_lines l ON l.challan_id = c.id
    WHERE ($1 = '' OR c.direction = $1)
      AND (
        $2 = ''
        OR ($2 = 'OPEN' AND c.status = 'OPEN')
        OR ($2 = 'PARTIAL' AND c.status = 'PARTIAL')
        OR ($2 = 'RETURNED' AND c.status = 'RETURNED')
        OR ($2 = 'BILL' AND c.direction = 'INWARD' AND c.status = 'RETURNED'
            AND NOT EXISTS (SELECT 1 FROM invoice_challans ic WHERE ic.challan_id = c.id))
      )
    ORDER BY c.date DESC, CAST(c.challan_no AS INTEGER) DESC, l.id
  `,
    [dir, status],
  );
}

export async function loadLines(challanId: number): Promise<ChallanLine[]> {
  return selectAll<ChallanLine>("SELECT * FROM challan_lines WHERE challan_id = $1 ORDER BY id", [challanId]);
}

export async function loadParties(q: string): Promise<Party[]> {
  return selectAll<Party>(
    `SELECT * FROM parties
     WHERE $1 = '' OR name LIKE $2 OR gst_no LIKE $2 OR address LIKE $2 OR branch_division LIKE $2
     ORDER BY name`,
    [q, LIKE(q)],
  );
}

export async function saveParty(input: Omit<Party, "id"> & { id?: number }): Promise<number> {
  if (input.id) {
    await run(
      `UPDATE parties SET name=$1, contact_person=$2, phone=$3, email=$4, gst_no=$5, pan_no=$6, address=$7, branch_division=$8 WHERE id=$9`,
      [
        input.name,
        input.contact_person,
        input.phone,
        input.email,
        input.gst_no,
        input.pan_no,
        input.address,
        input.branch_division,
        input.id,
      ],
    );
    return input.id;
  }
  const id = Date.now();
  await run(
    `INSERT INTO parties (id, name, contact_person, phone, email, gst_no, pan_no, address, branch_division)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      id,
      input.name,
      input.contact_person,
      input.phone,
      input.email,
      input.gst_no,
      input.pan_no,
      input.address,
      input.branch_division,
    ],
  );
  return id;
}

export async function loadItems(q: string): Promise<CatalogItem[]> {
  return selectAll<CatalogItem>(
    `SELECT * FROM item_catalog
     WHERE $1 = '' OR name LIKE $2 OR hsn_sac LIKE $2 OR category LIKE $2
     ORDER BY usage_count DESC, name`,
    [q, LIKE(q)],
  );
}

export async function saveItem(input: Omit<CatalogItem, "id" | "usage_count"> & { id?: number }): Promise<number> {
  if (input.id) {
    await run(
      `UPDATE item_catalog SET name=$1, hsn_sac=$2, category=$3, default_rate_paise=$4, grade=$5 WHERE id=$6`,
      [input.name, input.hsn_sac, input.category, input.default_rate_paise, input.grade, input.id],
    );
    return input.id;
  }
  const id = Date.now();
  await run(
    `INSERT INTO item_catalog (id, name, hsn_sac, category, default_rate_paise, grade, usage_count)
     VALUES ($1,$2,$3,$4,$5,$6,0)`,
    [id, input.name, input.hsn_sac, input.category, input.default_rate_paise, input.grade],
  );
  return id;
}

export async function loadInvoices(q: string, pay = ""): Promise<Invoice[]> {
  return selectAll<Invoice>(
    `SELECT i.*, p.name AS party_name, p.gst_no, p.address,
        COALESCE((SELECT SUM(amount_paise) FROM invoice_payments pay WHERE pay.invoice_id = i.id), 0) AS received_paise
     FROM invoices i
     LEFT JOIN parties p ON p.id = i.party_id
     WHERE ($1 = '' OR i.invoice_no LIKE $2 OR p.name LIKE $2)
       AND ($3 = '' OR ($3 = 'PENDING' AND i.payment_status != 'PAID') OR ($3 != 'PENDING' AND i.payment_status = $3))
     ORDER BY i.date DESC, CAST(i.invoice_no AS INTEGER) DESC`,
    [q, LIKE(q), pay],
  );
}

export async function loadInvoicePayments(invoiceId: number): Promise<InvoicePayment[]> {
  return selectAll<InvoicePayment>(
    "SELECT * FROM invoice_payments WHERE invoice_id = $1 ORDER BY paid_on, id",
    [invoiceId],
  );
}

export async function saveInvoicePayment(input: {
  invoiceId: number;
  status: "PAID" | "PENDING" | "PARTIAL";
  amountPaise?: number;
  paidOn: string;
}) {
  const invoice = await loadInvoice(input.invoiceId);
  if (!invoice) throw new Error("That bill could not be found.");
  const received = (await selectOne<{ received_paise: number }>(
    "SELECT COALESCE(SUM(amount_paise), 0) AS received_paise FROM invoice_payments WHERE invoice_id = $1",
    [input.invoiceId],
  ))?.received_paise ?? 0;
  const balance = invoice.grand_paise - received;

  if (input.status === "PENDING") {
    await run("DELETE FROM invoice_payments WHERE invoice_id = $1", [input.invoiceId]);
    await run("UPDATE invoices SET payment_status = 'PENDING', payment_date = NULL WHERE id = $1", [input.invoiceId]);
    return;
  }

  if (input.status === "PAID") {
    if (balance > 0) {
      await run(
        "INSERT INTO invoice_payments (invoice_id, amount_paise, paid_on) VALUES ($1, $2, $3)",
        [input.invoiceId, balance, input.paidOn],
      );
    }
    await run("UPDATE invoices SET payment_status = 'PAID', payment_date = $1 WHERE id = $2", [input.paidOn, input.invoiceId]);
    return;
  }

  const amount = input.amountPaise ?? 0;
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("Enter the amount received.");
  if (balance <= 0) throw new Error("This bill is already paid.");
  if (amount > balance) throw new Error("That is more than the balance still due.");
  await run(
    "INSERT INTO invoice_payments (invoice_id, amount_paise, paid_on) VALUES ($1, $2, $3)",
    [input.invoiceId, amount, input.paidOn],
  );
  const status = received + amount >= invoice.grand_paise ? "PAID" : "PARTIAL";
  await run("UPDATE invoices SET payment_status = $1, payment_date = $2 WHERE id = $3", [status, input.paidOn, input.invoiceId]);
}

export async function loadInvoice(id: number): Promise<Invoice | null> {
  return selectOne<Invoice>(
    `SELECT i.*, p.name AS party_name, p.gst_no, p.address, p.branch_division
     FROM invoices i LEFT JOIN parties p ON p.id = i.party_id WHERE i.id = $1`,
    [id],
  );
}

export async function loadInvoiceLines(id: number): Promise<InvoiceLine[]> {
  return selectAll<InvoiceLine>("SELECT * FROM invoice_lines WHERE invoice_id = $1 ORDER BY id", [id]);
}

export async function loadShop(): Promise<ShopProfile> {
  return (await selectOne<ShopProfile>("SELECT * FROM shop_profile WHERE id = 1"))!;
}

export async function saveShop(profile: ShopProfile) {
  const gstin = profile.gstin.trim().toUpperCase();
  if (!profile.legal_name.trim()) throw new Error("Enter the organisation name.");
  if (!/^(0[1-9]|[1-3][0-9]|97)$/.test(profile.gst_state)) throw new Error("Choose a valid GST state code.");
  if (gstin && (!/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]{3}$/.test(gstin) || !gstin.startsWith(profile.gst_state))) {
    throw new Error("Enter a valid GSTIN that matches the organisation’s state.");
  }
  if (!Number.isInteger(profile.default_gst_rate_bp) || profile.default_gst_rate_bp < 0 || profile.default_gst_rate_bp > 10000) {
    throw new Error("Enter a GST rate between 0 and 100%.");
  }
  await run(
    `UPDATE shop_profile SET legal_name=$1, tagline=$2, address=$3, gstin=$4, msme=$5, phone=$6, email=$7,
       website=$8, bank_name=$9, account_no=$10, ifsc=$11, upi_id=$12, gst_state=$13, default_gst_rate_bp=$14 WHERE id=1`,
    [profile.legal_name.trim(), profile.tagline.trim(), profile.address.trim(), gstin, profile.msme.trim(), profile.phone.trim(),
      profile.email.trim(), profile.website.trim(), profile.bank_name.trim(), profile.account_no.trim(), profile.ifsc.trim().toUpperCase(),
      profile.upi_id.trim(), profile.gst_state, profile.default_gst_rate_bp],
  );
}

export async function completeSetup(profile: ShopProfile, pins?: { operatorHash: string; ownerHash: string }) {
  if (pins && (pins.operatorHash === pins.ownerHash || !/^[a-f0-9]{64}$/.test(pins.operatorHash) || !/^[a-f0-9]{64}$/.test(pins.ownerHash))) {
    throw new Error("Choose two different PINs.");
  }
  await saveShop(profile);
  if (pins) await savePins(pins.operatorHash, pins.ownerHash);
  await run("UPDATE settings SET onboarded=1 WHERE id=1 AND operator_pin_hash IS NOT NULL AND owner_pin_hash IS NOT NULL");
  if (!(await loadSettings()).onboarded) throw new Error("Set both PINs to finish setup.");
}

export interface DocumentType {
  id: number;
  direction: Direction;
  name: string;
}

export async function loadDocumentTypes(): Promise<DocumentType[]> {
  return selectAll<DocumentType>("SELECT * FROM document_types ORDER BY direction, id");
}

export async function saveDocumentType(input: Omit<DocumentType, "id"> & { id?: number }) {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name || name.length > 80) throw new Error("Enter a document name of 1–80 characters.");
  if (await selectOne("SELECT 1 FROM document_types WHERE direction=$1 AND name=$2 COLLATE NOCASE AND id<>$3",
    [input.direction, name, input.id ?? 0])) throw new Error("That document type already exists for this direction.");
  if (input.id) await run("UPDATE document_types SET name=$1 WHERE id=$2 AND direction=$3", [name, input.id, input.direction]);
  else await run("INSERT INTO document_types (direction,name) VALUES ($1,$2)", [input.direction, name]);
}

export async function loadRelatedOutwards(inwardId: number) {
  return selectAll<Challan>(
    `SELECT c.*, p.name AS party_name FROM challans c JOIN parties p ON p.id=c.party_id
     WHERE c.direction='OUTWARD' AND (c.reference_challan_id=$1 OR EXISTS(
       SELECT 1 FROM challan_lines o JOIN challan_lines i ON i.id=o.ref_line_id
       WHERE o.challan_id=c.id AND i.challan_id=$1
     )) ORDER BY c.date DESC, c.id DESC`,
    [inwardId],
  );
}

export interface OutwardMovement {
  line_id: number;
  outward_id: number;
  challan_no: string;
  qty_milli: number;
}

export async function loadOutwardMovements(inwardId: number): Promise<OutwardMovement[]> {
  return selectAll<OutwardMovement>(
    `SELECT i.id AS line_id, c.id AS outward_id, c.challan_no, sum(o.qty_milli) AS qty_milli
     FROM challan_lines i JOIN challan_lines o ON o.ref_line_id=i.id
     JOIN challans c ON c.id=o.challan_id AND c.direction='OUTWARD'
     WHERE i.challan_id=$1 GROUP BY i.id,c.id ORDER BY c.date,c.id`,
    [inwardId],
  );
}

export interface NewLine {
  id?: number;
  description: string;
  qty: number;
  rateRupees: number;
  hsn_sac: string;
  category: string;
  grade: string;
  ident_no: string;
  item_id: number | null;
  refLineId?: number | null;
  refGatePassNo?: string;
}

export async function deleteChallan(id: number): Promise<void> {
  await invoke("delete_challan", { id });
}

export interface BillableChallan {
  id: number;
  challan_no: string;
  date: string;
  gate_pass_no: string;
  po_no: string;
  party_id: number;
  party_name: string;
  gst_no: string;
  address: string;
}

export interface BillableLine {
  id: number;
  challan_id: number;
  challan_no: string;
  gate_pass_no: string;
  description: string;
  ident_no: string;
  grade: string;
  qty_milli: number;
  rate_paise: number;
  hsn_sac: string;
  category: string;
}

export async function loadBillableChallans(partyId: number): Promise<BillableChallan[]> {
  return selectAll<BillableChallan>(
    `SELECT c.id, c.challan_no, c.date, coalesce(c.gate_pass_no,'') AS gate_pass_no, coalesce(c.po_no,'') AS po_no,
            c.party_id, p.name AS party_name, coalesce(p.gst_no,'') AS gst_no, coalesce(p.address,'') AS address
     FROM challans c JOIN parties p ON p.id = c.party_id
     WHERE c.party_id = $1 AND c.direction = 'INWARD' AND c.status = 'RETURNED'
       AND NOT EXISTS (SELECT 1 FROM invoice_challans ic WHERE ic.challan_id = c.id)
     ORDER BY c.date, CAST(c.challan_no AS INTEGER), c.id`,
    [partyId],
  );
}

export async function loadBillableLines(ids: number[]): Promise<BillableLine[]> {
  if (!ids.length || ids.some((id) => !Number.isInteger(id))) return [];
  const marks = ids.map((_, index) => `$${index + 1}`).join(", ");
  return selectAll<BillableLine>(
    `SELECT l.id, l.challan_id, c.challan_no, coalesce(c.gate_pass_no,'') AS gate_pass_no,
            l.description, coalesce(l.ident_no,'') AS ident_no, coalesce(l.grade,'') AS grade,
            l.qty_milli, l.rate_paise, coalesce(l.hsn_sac,'') AS hsn_sac, coalesce(l.category,'') AS category
     FROM challan_lines l JOIN challans c ON c.id = l.challan_id
     WHERE l.challan_id IN (${marks})
     ORDER BY c.date, c.id, l.id`,
    ids,
  );
}

export async function nextInvoiceNo(): Promise<number> {
  const row = await selectOne<{ n: number }>(
    "SELECT max(48, coalesce(max(CAST(invoice_no AS INTEGER)), 0)) + 1 AS n FROM invoices",
  );
  return row?.n ?? 49;
}

export async function deleteInvoice(id: number): Promise<void> {
  await invoke("delete_invoice", { id });
}

export async function updateInvoiceDate(id: number, date: string): Promise<void> {
  await invoke("update_invoice_date", { id, date });
}

export async function backupDatabase(): Promise<string> {
  return invoke<string>("backup_database");
}

export async function restoreDatabase(ownerPin: string): Promise<string> {
  await closeDb();
  try {
    return await invoke<string>("restore_database", { ownerPin });
  } catch (cause) {
    await closeDb();
    throw cause;
  }
}

export interface Expense {
  id: number;
  date: string;
  category: string;
  amount_paise: number;
  description: string;
  payment_mode: string;
  vendor_name: string;
  reference_no: string;
}

export interface ExtraIncome {
  id: number;
  date: string;
  source_category: string;
  amount_paise: number;
  description: string;
  payment_mode: string;
  payer_name: string;
  reference_no: string;
}

export interface WorkEnquiry {
  id: number;
  date: string;
  party_name: string;
  phone: string;
  work_description: string;
  deal_paise: number;
  advance_paise: number;
  remaining_paise: number;
  closing_status: string;
  expected_closing_date: string;
  follow_up_notes: string;
  payment_mode: string;
}

export interface Employee {
  id: number;
  name: string;
  designation: string;
  phone: string;
  hourly_rate_paise: number;
  shift_minutes: number;
  joining_date: string;
  status: string;
}

export interface AttendanceRow {
  employee_id: number;
  name: string;
  designation: string;
  hourly_rate_paise: number;
  shift_minutes: number;
  status: string;
  minutes: number;
  wage_paise: number;
  notes: string;
  saved: number;
}

export interface MonthAttendance {
  employee_id: number;
  name: string;
  present_days: number;
  half_days: number;
  absent_days: number;
  overtime_days: number;
  leave_days: number;
  minutes: number;
  wage_paise: number;
}

function requireDate(value: string, label: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`Enter a valid ${label}.`);
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(`Enter a valid ${label}.`);
  }
}

function requireText(value: string, label: string) {
  const text = value.trim();
  if (!text) throw new Error(`Enter the ${label}.`);
  return text;
}

function requirePaise(value: number, label: string, allowZero = false) {
  if (!Number.isInteger(value) || value < 0 || (!allowZero && value === 0)) {
    throw new Error(`Enter the ${label}.`);
  }
  return value;
}

export async function loadExpenses(): Promise<Expense[]> {
  return selectAll("SELECT * FROM expenses ORDER BY date DESC, id DESC");
}

export async function saveExpense(input: Omit<Expense, "id"> & { id?: number }) {
  requireDate(input.date, "expense date");
  const category = requireText(input.category, "category");
  const amount = requirePaise(input.amount_paise, "amount");
  if (input.id) {
    await run(
      `UPDATE expenses SET date=$1, category=$2, amount_paise=$3, description=$4, payment_mode=$5, vendor_name=$6, reference_no=$7 WHERE id=$8`,
      [input.date, category, amount, input.description.trim(), input.payment_mode, input.vendor_name.trim(), input.reference_no.trim(), input.id],
    );
    return input.id;
  }
  return run(
    `INSERT INTO expenses(date, category, amount_paise, description, payment_mode, vendor_name, reference_no) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [input.date, category, amount, input.description.trim(), input.payment_mode, input.vendor_name.trim(), input.reference_no.trim()],
  );
}

export async function deleteExpense(id: number) {
  await run("DELETE FROM expenses WHERE id=$1", [id]);
}

export async function loadExtraIncomes(): Promise<ExtraIncome[]> {
  return selectAll("SELECT * FROM extra_incomes ORDER BY date DESC, id DESC");
}

export async function saveExtraIncome(input: Omit<ExtraIncome, "id"> & { id?: number }) {
  requireDate(input.date, "income date");
  const category = requireText(input.source_category, "category");
  const amount = requirePaise(input.amount_paise, "amount");
  if (input.id) {
    await run(
      `UPDATE extra_incomes SET date=$1, source_category=$2, amount_paise=$3, description=$4, payment_mode=$5, payer_name=$6, reference_no=$7 WHERE id=$8`,
      [input.date, category, amount, input.description.trim(), input.payment_mode, input.payer_name.trim(), input.reference_no.trim(), input.id],
    );
    return input.id;
  }
  return run(
    `INSERT INTO extra_incomes(date, source_category, amount_paise, description, payment_mode, payer_name, reference_no) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [input.date, category, amount, input.description.trim(), input.payment_mode, input.payer_name.trim(), input.reference_no.trim()],
  );
}

export async function deleteExtraIncome(id: number) {
  await run("DELETE FROM extra_incomes WHERE id=$1", [id]);
}

export async function loadEnquiries(): Promise<WorkEnquiry[]> {
  return selectAll("SELECT * FROM work_enquiries ORDER BY date DESC, id DESC");
}

export async function saveEnquiry(input: Omit<WorkEnquiry, "id" | "remaining_paise"> & { id?: number }) {
  requireDate(input.date, "enquiry date");
  const party = requireText(input.party_name, "party name");
  const work = requireText(input.work_description, "work description");
  const deal = requirePaise(input.deal_paise, "deal amount", true);
  const advance = requirePaise(input.advance_paise, "advance", true);
  if (advance > deal) throw new Error("The advance cannot be more than the deal amount.");
  if (input.expected_closing_date) requireDate(input.expected_closing_date, "expected closing date");
  const remaining = deal - advance;
  const values = [input.date, party, input.phone.trim(), work, deal, advance, remaining, input.closing_status, input.expected_closing_date, input.follow_up_notes.trim(), input.payment_mode];
  if (input.id) {
    await run(
      `UPDATE work_enquiries SET date=$1, party_name=$2, phone=$3, work_description=$4, deal_paise=$5, advance_paise=$6, remaining_paise=$7, closing_status=$8, expected_closing_date=$9, follow_up_notes=$10, payment_mode=$11 WHERE id=$12`,
      [...values, input.id],
    );
    return input.id;
  }
  return run(
    `INSERT INTO work_enquiries(date, party_name, phone, work_description, deal_paise, advance_paise, remaining_paise, closing_status, expected_closing_date, follow_up_notes, payment_mode)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    values,
  );
}

export async function deleteEnquiry(id: number) {
  await run("DELETE FROM work_enquiries WHERE id=$1", [id]);
}

export async function billedInRange(from: string, to: string): Promise<number> {
  const row = await selectOne<{ paise: number }>(
    `SELECT coalesce(sum(grand_paise), 0) AS paise FROM invoices
     WHERE ($1 = '' OR date >= $1) AND ($2 = '' OR date <= $2)`,
    [from, to],
  );
  return row?.paise ?? 0;
}

export async function loadEmployees(): Promise<Employee[]> {
  return selectAll("SELECT * FROM employees ORDER BY status, name");
}

export async function saveEmployee(input: Omit<Employee, "id"> & { id?: number }) {
  const name = requireText(input.name, "employee name");
  const rate = requirePaise(input.hourly_rate_paise, "hourly rate", true);
  if (!Number.isInteger(input.shift_minutes) || input.shift_minutes < 1 || input.shift_minutes > 1440) {
    throw new Error("Enter the shift hours.");
  }
  if (input.joining_date) requireDate(input.joining_date, "joining date");
  if (input.status !== "ACTIVE" && input.status !== "INACTIVE") throw new Error("Choose active or inactive.");
  if (input.id) {
    await run(
      `UPDATE employees SET name=$1, designation=$2, phone=$3, hourly_rate_paise=$4, shift_minutes=$5, joining_date=$6, status=$7 WHERE id=$8`,
      [name, input.designation.trim(), input.phone.trim(), rate, input.shift_minutes, input.joining_date, input.status, input.id],
    );
    return input.id;
  }
  return run(
    `INSERT INTO employees(name, designation, phone, hourly_rate_paise, shift_minutes, joining_date, status) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [name, input.designation.trim(), input.phone.trim(), rate, input.shift_minutes, input.joining_date, input.status],
  );
}

export async function deleteEmployee(id: number) {
  const used = await selectOne<{ n: number }>("SELECT count(*) AS n FROM attendance WHERE employee_id=$1", [id]);
  if ((used?.n ?? 0) > 0) throw new Error("This person has attendance. Mark them inactive instead.");
  await run("DELETE FROM employees WHERE id=$1", [id]);
}

export async function loadAttendanceDay(date: string): Promise<AttendanceRow[]> {
  requireDate(date, "attendance date");
  return selectAll(
    `SELECT e.id AS employee_id, e.name, e.designation, e.hourly_rate_paise, e.shift_minutes,
            coalesce(a.status, 'PRESENT') AS status,
            coalesce(a.minutes, e.shift_minutes) AS minutes,
            coalesce(a.wage_paise, 0) AS wage_paise,
            coalesce(a.notes, '') AS notes,
            CASE WHEN a.id IS NULL THEN 0 ELSE 1 END AS saved
     FROM employees e
     LEFT JOIN attendance a ON a.employee_id = e.id AND a.date = $1
     WHERE e.status = 'ACTIVE'
     ORDER BY e.name`,
    [date],
  );
}

export async function saveAttendanceDay(date: string, records: { employeeId: number; status: string; minutes: number; notes: string }[]) {
  await invoke("save_attendance", { date, records });
}

export async function loadAttendanceMonth(month: string): Promise<MonthAttendance[]> {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("Enter a valid month.");
  return selectAll(
    `SELECT e.id AS employee_id, e.name,
            coalesce(sum(CASE WHEN a.status='PRESENT' THEN 1 ELSE 0 END), 0) AS present_days,
            coalesce(sum(CASE WHEN a.status='HALF_DAY' THEN 1 ELSE 0 END), 0) AS half_days,
            coalesce(sum(CASE WHEN a.status='ABSENT' THEN 1 ELSE 0 END), 0) AS absent_days,
            coalesce(sum(CASE WHEN a.status='OVERTIME' THEN 1 ELSE 0 END), 0) AS overtime_days,
            coalesce(sum(CASE WHEN a.status='LEAVE' THEN 1 ELSE 0 END), 0) AS leave_days,
            coalesce(sum(a.minutes), 0) AS minutes,
            coalesce(sum(a.wage_paise), 0) AS wage_paise
     FROM employees e
     LEFT JOIN attendance a ON a.employee_id = e.id AND a.date LIKE $1
     WHERE e.status = 'ACTIVE' OR a.id IS NOT NULL
     GROUP BY e.id
     ORDER BY e.name`,
    [`${month}-%`],
  );
}

export async function createInvoice(input: {
  partyId: number;
  date: string;
  challanIds: number[];
  rates: { challanLineId: number; ratePaise: number }[];
}): Promise<number> {
  return invoke<number>("create_invoice", { input });
}

export async function saveChallan(input: {
  id?: number;
  direction: Direction;
  partyId: number;
  date: string;
  gatePass: string;
  docType: string;
  poNo: string;
  referenceChallanId?: number | null;
  lines: NewLine[];
}): Promise<number> {
  return invoke<number>("save_challan", { input: {
    ...input,
    lines: input.lines.map(({ qty, rateRupees, ...line }) => ({
      ...line, qtyMilli: Math.round(qty * 1000), ratePaise: Math.round(rateRupees * 100),
    })),
  } });
}

