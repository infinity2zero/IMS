import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const here = path.dirname(new URL(import.meta.url).pathname);
const desktop = path.resolve(here, "..");
const root = path.resolve(desktop, "..");
const dumpPath = path.join(root, "archive", "vishwakarma_db_backup.sql");
const octPath = path.join(root, "archive", "vishwakarma_full_backup_2026-10-11.json");
const schemaPath = path.join(desktop, "src-tauri/migrations/001_init.sql");
const outPath = path.join(desktop, "src-tauri/vishwakarma.db");

function parseInserts(sql) {
  const rows = [];
  const needle = "INSERT INTO ";
  let i = 0;
  while (i < sql.length) {
    const start = sql.indexOf(needle, i);
    if (start < 0) break;
    const paren = sql.indexOf("(", start);
    const table = sql.slice(start + needle.length, paren).trim();
    const colsEnd = sql.indexOf(")", paren);
    const cols = sql.slice(paren + 1, colsEnd).split(",").map((s) => s.trim());
    const valuesAt = sql.indexOf("VALUES", colsEnd);
    let p = sql.indexOf("(", valuesAt) + 1;
    const values = [];
    while (p < sql.length) {
      while (p < sql.length && " \n\r\t".includes(sql[p])) p++;
      if (sql.startsWith("NULL", p) && !/[A-Za-z0-9_]/.test(sql[p + 4] || "")) {
        values.push(null);
        p += 4;
      } else if (sql[p] === "'") {
        p++;
        let text = "";
        while (p < sql.length) {
          if (sql[p] === "'") {
            if (sql[p + 1] === "'") {
              text += "'";
              p += 2;
              continue;
            }
            p++;
            break;
          }
          text += sql[p++];
        }
        values.push(text);
      } else {
        let text = "";
        while (p < sql.length && sql[p] !== "," && sql[p] !== ")") text += sql[p++];
        const raw = text.trim();
        values.push(raw === "" ? null : Number(raw));
      }
      while (p < sql.length && " \n\r\t".includes(sql[p])) p++;
      if (sql[p] === ",") {
        p++;
        continue;
      }
      if (sql[p] === ")") break;
      throw new Error(`Bad SQL near ${sql.slice(p, p + 40)}`);
    }
    const row = {};
    cols.forEach((col, index) => {
      row[col] = values[index];
    });
    rows.push({ table, row });
    i = p + 1;
  }
  return rows;
}

function norm(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

function paise(rupees) {
  return Math.round((Number(rupees) || 0) * 100);
}

function milli(qty) {
  return Math.round((Number(qty) || 0) * 1000);
}

function statusOf(flag, direction) {
  if (direction !== "INWARD") return flag === "Y" ? "RETURNED" : "OPEN";
  if (flag === "Y") return "RETURNED";
  if (flag === "?") return "PARTIAL";
  return "OPEN";
}

function categoryOf(raw, hsn, docType) {
  const value = String(raw || "").toUpperCase();
  if (value.includes("NEW")) return "NEW_ITEM";
  if (value.includes("REPAIR")) return "REPAIR";
  if (String(hsn) === "8448" || String(docType).includes("NEW")) return "NEW_ITEM";
  return "REPAIR";
}

const sql = fs.readFileSync(dumpPath, "utf8");
const parsed = parseInserts(sql);
const parties = parsed.filter((r) => r.table === "parties").map((r) => r.row);
const challans = parsed.filter((r) => r.table === "challans").map((r) => r.row);
const items = parsed.filter((r) => r.table === "challan_items").map((r) => r.row);
const invoices = parsed.filter((r) => r.table === "invoices").map((r) => r.row);

const oct = JSON.parse(fs.readFileSync(octPath, "utf8"));
const poByChallan = new Map();
const categoryByItem = new Map();
for (const challan of oct.tables?.challans || []) {
  if (challan.po_no) poByChallan.set(Number(challan.id), String(challan.po_no));
  for (const item of challan.items || []) {
    if (item.category) categoryByItem.set(Number(item.id), String(item.category));
  }
}

const partyIds = new Set(parties.map((p) => Number(p.id)));
const challanIds = new Set(challans.map((c) => Number(c.id)));
const invoiceIds = new Set(invoices.map((i) => Number(i.id)));

const catalog = new Map();
let nextCatalogId = 1;
function catalogFor(item, docType) {
  const key = norm(item.item_description);
  const category = categoryOf(categoryByItem.get(Number(item.id)), item.hsn_sac, docType);
  const hsn = item.hsn_sac || (category === "NEW_ITEM" ? "8448" : "998717");
  let entry = catalog.get(key);
  if (!entry) {
    entry = {
      id: nextCatalogId++,
      name: String(item.item_description || "").trim() || "Untitled item",
      hsn_sac: String(hsn),
      category,
      default_rate_paise: paise(item.rate),
      grade: String(item.grade || ""),
      usage_count: 0,
    };
    catalog.set(key, entry);
  }
  entry.usage_count += 1;
  if (!entry.default_rate_paise && item.rate) entry.default_rate_paise = paise(item.rate);
  if (category === "NEW_ITEM") entry.category = "NEW_ITEM";
  return entry;
}

const challanById = new Map(challans.map((c) => [Number(c.id), c]));
const lines = items.map((item) => {
  const challan = challanById.get(Number(item.challan_id));
  const entry = catalogFor(item, challan?.doc_type);
  const qtyMilli = milli(item.qty);
  return {
    id: Number(item.id),
    challan_id: Number(item.challan_id),
    item_id: entry.id,
    description: entry.name,
    ident_no: String(item.ident_no || ""),
    grade: String(item.grade || ""),
    qty_milli: qtyMilli,
    bal_qty_milli: qtyMilli,
    rate_paise: paise(item.rate),
    hsn_sac: entry.hsn_sac,
    category: entry.category,
    ref_line_id: null,
    ref_gate_pass_no: item.ref_gate_pass_no ? String(item.ref_gate_pass_no) : "",
  };
});

const linesByChallan = new Map();
for (const line of lines) {
  const list = linesByChallan.get(line.challan_id) || [];
  list.push(line);
  linesByChallan.set(line.challan_id, list);
}
const lineById = new Map(lines.map((line) => [line.id, line]));

for (const challan of challans) {
  if (challan.direction !== "OUTWARD" || challan.reference_challan_id == null) continue;
  const inwardLines = linesByChallan.get(Number(challan.reference_challan_id)) || [];
  const used = new Set();
  const outwardLines = linesByChallan.get(Number(challan.id)) || [];
  for (const line of outwardLines) {
    const match = inwardLines.find(
      (inward) => !used.has(inward.id) && norm(inward.description) === norm(line.description),
    );
    if (!match) continue;
    line.ref_line_id = match.id;
    match.bal_qty_milli = Math.max(0, match.bal_qty_milli - line.qty_milli);
    used.add(match.id);
  }
  for (const line of outwardLines) {
    if (line.ref_line_id) continue;
    const match =
      inwardLines.find((inward) => !used.has(inward.id) && inward.bal_qty_milli > 0) ||
      inwardLines.find((inward) => inward.bal_qty_milli > 0);
    if (!match) continue;
    line.ref_line_id = match.id;
    match.bal_qty_milli = Math.max(0, match.bal_qty_milli - line.qty_milli);
    used.add(match.id);
  }
}

for (const line of lines) {
  const challan = challanById.get(line.challan_id);
  if (!challan || challan.direction !== "INWARD") continue;
  const linked = [...lineById.values()].some((other) => other.ref_line_id === line.id);
  if (linked) continue;
  if (challan.returned_status === "Y") line.bal_qty_milli = 0;
  else if (challan.returned_status === "N") line.bal_qty_milli = line.qty_milli;
  else {
    const stored = milli(
      items.find((item) => Number(item.id) === line.id)?.bal_qty,
    );
    line.bal_qty_milli =
      stored > 0 && stored < line.qty_milli ? stored : Math.max(1, Math.floor(line.qty_milli / 2));
  }
}

const links = [];
const seenLink = new Set();
function addLink(invoiceId, challanId) {
  if (!invoiceIds.has(invoiceId) || !challanIds.has(challanId)) return;
  const key = `${invoiceId}:${challanId}`;
  if (seenLink.has(key)) return;
  seenLink.add(key);
  links.push({ invoice_id: invoiceId, challan_id: challanId });
}
for (const link of oct.tables?.invoice_challans || []) {
  addLink(Number(link.invoice_id), Number(link.challan_id));
}
const linkedInvoices = new Set(links.map((link) => link.invoice_id));
for (const invoice of invoices) {
  if (!linkedInvoices.has(Number(invoice.id))) addLink(Number(invoice.id), Number(invoice.challan_id));
}

const usedNumbers = new Set();
const mappedChallans = challans.map((challan) => {
  let number = String(challan.challan_no ?? "").trim() || "-";
  const direction = String(challan.direction || "OUTWARD");
  let key = `${direction}:${number}`;
  if (usedNumbers.has(key)) {
    number = `${number}#${challan.id}`;
    key = `${direction}:${number}`;
  }
  usedNumbers.add(key);
  return {
    id: Number(challan.id),
    challan_no: number,
    direction,
    date: String(challan.date),
    gate_pass_no: String(challan.gate_pass_no || "").trim(),
    department: String(challan.department || ""),
    doc_type: String(challan.doc_type || "MATERIAL OUTWARD"),
    party_id: Number(challan.party_id),
    status: statusOf(challan.returned_status, direction),
    reference_challan_id:
      challan.reference_challan_id == null ? null : Number(challan.reference_challan_id),
    po_no: poByChallan.get(Number(challan.id)) || "",
    wo_no: "",
    returned_status: challan.returned_status,
  };
});

function maxNumeric(rows, direction) {
  let max = direction === "OUTWARD" ? 369 : 0;
  for (const row of rows) {
    if (direction && row.direction !== direction) continue;
    const value = String(row.challan_no);
    if (!/^\d+$/.test(value)) continue;
    max = Math.max(max, Number(value));
  }
  return max;
}

if (fs.existsSync(outPath)) fs.rmSync(outPath);
const db = new DatabaseSync(outPath);
db.exec("PRAGMA foreign_keys = OFF;");
db.exec(fs.readFileSync(schemaPath, "utf8"));

const insertParty = db.prepare(
  `INSERT INTO parties (id, name, contact_person, phone, email, gst_no, pan_no, address, branch_division)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);
const insertItem = db.prepare(
  `INSERT INTO item_catalog (id, name, hsn_sac, category, default_rate_paise, grade, usage_count)
   VALUES (?, ?, ?, ?, ?, ?, ?)`,
);
const insertChallan = db.prepare(
  `INSERT INTO challans (id, challan_no, direction, date, gate_pass_no, department, doc_type, party_id, status, reference_challan_id, po_no, wo_no)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
);
const insertLine = db.prepare(
  `INSERT INTO challan_lines (id, challan_id, item_id, description, ident_no, grade, qty_milli, bal_qty_milli, rate_paise, hsn_sac, category, ref_line_id, ref_gate_pass_no)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);
const insertInvoice = db.prepare(
  `INSERT INTO invoices (id, invoice_no, date, party_id, taxable_paise, gst_rate_bp, tax_paise, grand_paise, payment_status, payment_date)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);
const insertLink = db.prepare(`INSERT INTO invoice_challans (invoice_id, challan_id) VALUES (?, ?)`);
const insertInvoiceLine = db.prepare(
  `INSERT INTO invoice_lines (invoice_id, challan_line_id, description, hsn_sac, category, qty_milli, rate_paise, taxable_paise, ident_no, grade, gate_pass_no, challan_no)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

for (const party of parties) {
  if (!partyIds.has(Number(party.id))) continue;
  insertParty.run(
    Number(party.id),
    party.name,
    party.contact_person || "",
    party.phone || "",
    party.email || "",
    String(party.gst_no || "").trim(),
    party.pan_no || "",
    party.address || "",
    party.branch_division || "",
  );
}
for (const item of catalog.values()) {
  insertItem.run(
    item.id,
    item.name,
    item.hsn_sac,
    item.category,
    item.default_rate_paise,
    item.grade,
    item.usage_count,
  );
}
for (const challan of mappedChallans) {
  if (!partyIds.has(challan.party_id)) continue;
  insertChallan.run(
    challan.id,
    challan.challan_no,
    challan.direction,
    challan.date,
    challan.gate_pass_no,
    challan.department,
    challan.doc_type,
    challan.party_id,
    challan.status,
    challan.po_no,
    challan.wo_no,
  );
}
const updateRef = db.prepare(`UPDATE challans SET reference_challan_id = ? WHERE id = ?`);
for (const challan of mappedChallans) {
  if (challan.reference_challan_id && challanIds.has(challan.reference_challan_id)) {
    updateRef.run(challan.reference_challan_id, challan.id);
  }
}
const seenLineIds = new Set();
for (const line of lines) {
  if (!challanIds.has(line.challan_id) || seenLineIds.has(line.id)) continue;
  seenLineIds.add(line.id);
  insertLine.run(
    line.id,
    line.challan_id,
    line.item_id,
    line.description,
    line.ident_no,
    line.grade,
    line.qty_milli,
    line.bal_qty_milli,
    line.rate_paise,
    line.hsn_sac,
    line.category,
    line.ref_line_id,
    line.ref_gate_pass_no,
  );
}

const challanParty = new Map(mappedChallans.map((challan) => [challan.id, challan.party_id]));
for (const invoice of invoices) {
  const primary = Number(invoice.challan_id);
  insertInvoice.run(
    Number(invoice.id),
    String(invoice.invoice_no),
    String(invoice.date),
    challanParty.get(primary) ?? null,
    paise(invoice.total_amount),
    Math.round((Number(invoice.gst_rate) || 18) * 100),
    paise(invoice.tax_amount),
    paise(invoice.grand_total),
    invoice.payment_status || "PENDING",
    invoice.payment_date,
  );
}
for (const link of links) insertLink.run(link.invoice_id, link.challan_id);

const challanNo = new Map(mappedChallans.map((challan) => [challan.id, challan.challan_no]));
for (const link of links) {
  const header = challanById.get(link.challan_id);
  for (const line of linesByChallan.get(link.challan_id) || []) {
    insertInvoiceLine.run(
      link.invoice_id,
      line.id,
      line.description,
      line.hsn_sac,
      line.category,
      line.qty_milli,
      line.rate_paise,
      Math.round((line.qty_milli / 1000) * line.rate_paise),
      line.ident_no,
      line.grade,
      line.ref_gate_pass_no || String(header?.gate_pass_no || "").trim(),
      challanNo.get(link.challan_id) || "",
    );
  }
}

db.prepare(`INSERT INTO counters (name, value) VALUES (?, ?)`).run(
  "inward_challan",
  maxNumeric(mappedChallans, "INWARD"),
);
db.prepare(`INSERT INTO counters (name, value) VALUES (?, ?)`).run(
  "outward_challan",
  maxNumeric(mappedChallans, "OUTWARD"),
);
const maxInvoice = invoices.reduce((max, invoice) => {
  const value = String(invoice.invoice_no);
  return /^\d+$/.test(value) ? Math.max(max, Number(value)) : max;
}, 48);
db.prepare(`INSERT INTO counters (name, value) VALUES (?, ?)`).run("invoice", maxInvoice);
db.prepare(`UPDATE settings SET seed_stamp = ? WHERE id = 1`).run("2026-12-09");

const summary = db
  .prepare(
    `SELECT
      (SELECT COUNT(*) FROM parties) parties,
      (SELECT COUNT(*) FROM challans) challans,
      (SELECT COUNT(*) FROM invoices) invoices,
      (SELECT COUNT(*) FROM item_catalog) items,
      (SELECT COUNT(*) FROM challans WHERE direction = 'INWARD' AND status != 'RETURNED') open_jobs,
      (SELECT COALESCE(SUM(grand_paise), 0) FROM invoices WHERE payment_status != 'PAID') pending
     `,
  )
  .get();
db.exec("PRAGMA journal_mode = DELETE;");
db.close();
console.log(JSON.stringify(summary));
console.log(outPath);
