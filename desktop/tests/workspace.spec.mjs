import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { DatabaseSync } from "node:sqlite";

const baseURL = process.env.IMS_TEST_URL || "http://127.0.0.1:1420";
const schema = (file) => readFileSync(new URL(`../src-tauri/migrations/${file}`, import.meta.url), "utf8");

async function fixture(page, { onboarded = true } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(schema("001_init.sql"));
  db.exec(`
    ALTER TABLE settings ADD COLUMN onboarded INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE shop_profile ADD COLUMN gst_state TEXT NOT NULL DEFAULT '24';
    ALTER TABLE shop_profile ADD COLUMN default_gst_rate_bp INTEGER NOT NULL DEFAULT 1800;
    UPDATE shop_profile SET legal_name='Sample Works', address='Plot 11, Sample Industrial Park';
    INSERT INTO parties(id,name,gst_no,address) VALUES
      (1,'Sample Fabrication','24ABCDE1234F1Z5','Industrial Estate, Plot 12' || char(10) || 'Building 2, Third Floor' || char(10) || 'Umbergaon, Gujarat');
    INSERT INTO item_catalog (id,name,default_rate_paise) VALUES (10,'Test Drive Shaft',0), (11,'Test Bearing',1299);
    INSERT INTO challans(id,challan_no,direction,date,gate_pass_no,doc_type,party_id,status,reference_challan_id,po_no) VALUES
      (1,'491','INWARD','2026-12-07','TEST-GP-42','RECEIVED FOR REPAIR',1,'PARTIAL',NULL,'TEST-PO'),
      (2,'370','OUTWARD','2026-12-08','TEST-OUT','RETURNED AFTER REPAIR',1,'RETURNED',1,'TEST-PO');
    INSERT INTO challan_lines(id,challan_id,item_id,description,qty_milli,bal_qty_milli,rate_paise,ref_line_id) VALUES
      (20,1,10,'Test Drive Shaft',10000,6000,13000,NULL), (21,2,10,'Test Drive Shaft',4000,0,13000,20);
    INSERT INTO invoices(id,invoice_no,date,party_id,taxable_paise,tax_paise,grand_paise,payment_status)
      VALUES(1,'136','2026-12-09',1,130000,23400,153400,'PENDING');
    INSERT INTO invoice_lines(id,invoice_id,description,qty_milli,rate_paise,taxable_paise)
      VALUES(30,1,'Test Drive Shaft',10000,13000,130000);
  `);
  db.exec(schema("002_workspace.sql"));
  db.exec(schema("003_books.sql"));
  if (onboarded) db.exec("UPDATE settings SET onboarded=1, operator_pin_hash='setup', owner_pin_hash='setup'");
  const saves = [];
  await page.exposeFunction("testInvoke", (command, payload) => {
    if (command === "prepare_database") return "sqlite:test.db";
    if (command === "backup_database") return "/tmp/Vishwakarma_2026-12-21.db";
    if (command === "plugin:sql|close") return true;
    if (command === "restore_database") {
      if (payload.ownerPin !== "TEST2") throw new Error("That owner PIN does not match.");
      return "/tmp/Vishwakarma_2026-12-21.db";
    }
    if (command === "plugin:sql|load") return payload.db;
    if (command === "update_invoice_date") {
      const changed = db.prepare("UPDATE invoices SET date=? WHERE id=? AND date(?) = ?").run(payload.date, payload.id, payload.date, payload.date);
      if (!changed.changes) {
        const exists = db.prepare("SELECT 1 AS ok FROM invoices WHERE id=?").get(payload.id);
        throw new Error(exists ? "Enter a valid bill date." : "This bill no longer exists.");
      }
      return null;
    }
    if (command === "delete_invoice") {
      db.prepare("DELETE FROM invoice_payments WHERE invoice_id=?").run(payload.id);
      db.prepare("DELETE FROM invoice_lines WHERE invoice_id=?").run(payload.id);
      db.prepare("DELETE FROM invoice_challans WHERE invoice_id=?").run(payload.id);
      const removed = db.prepare("DELETE FROM invoices WHERE id=?").run(payload.id);
      if (!removed.changes) throw new Error("This bill no longer exists.");
      return null;
    }
    if (command === "create_invoice") {
      const { partyId, date, challanIds, rates } = payload.input;
      const rateByLine = new Map(rates.map((rate) => [rate.challanLineId, rate.ratePaise]));
      const marks = challanIds.map(() => "?").join(", ");
      const rows = db.prepare(
        `SELECT l.id, l.challan_id, l.description, l.qty_milli, l.hsn_sac, l.category, l.ident_no, l.grade,
                c.challan_no, c.gate_pass_no
         FROM challan_lines l JOIN challans c ON c.id = l.challan_id
         WHERE l.challan_id IN (${marks}) ORDER BY c.id, l.id`,
      ).all(...challanIds);
      let taxable = 0;
      for (const line of rows) taxable += Math.trunc((line.qty_milli * rateByLine.get(line.id) + 500) / 1000);
      const tax = Math.trunc((taxable * 1800 + 5000) / 10000);
      const max = db.prepare("SELECT coalesce(max(CAST(invoice_no AS INTEGER)), 0) AS n FROM invoices").get().n;
      const number = String(Math.max(48, max) + 1);
      const inserted = db.prepare(
        `INSERT INTO invoices(invoice_no, date, party_id, taxable_paise, gst_rate_bp, tax_paise, grand_paise, payment_status)
         VALUES (?, ?, ?, ?, 1800, ?, ?, 'PENDING')`,
      ).run(number, date, partyId, taxable, tax, taxable + tax);
      const invoiceId = Number(inserted.lastInsertRowid);
      for (const challanId of challanIds) {
        db.prepare("INSERT INTO invoice_challans(invoice_id, challan_id) VALUES (?, ?)").run(invoiceId, challanId);
      }
      for (const line of rows) {
        const rate = rateByLine.get(line.id);
        db.prepare(
          `INSERT INTO invoice_lines(invoice_id, challan_line_id, description, hsn_sac, category, qty_milli, rate_paise, taxable_paise, ident_no, grade, gate_pass_no, challan_no)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(invoiceId, line.id, line.description, line.hsn_sac, line.category, line.qty_milli, rate, Math.trunc((line.qty_milli * rate + 500) / 1000), line.ident_no, line.grade, line.gate_pass_no, line.challan_no);
      }
      return invoiceId;
    }
    if (command === "delete_challan") {
      db.prepare("DELETE FROM challans WHERE id=?").run(payload.id);
      return null;
    }
    if (command === "save_challan") {
      // Rust tests exercise the real transaction. Here the IPC boundary captures the assembled edit.
      saves.push(payload.input);
      if (payload.input.id) {
        db.prepare("UPDATE challans SET gate_pass_no=? WHERE id=?").run(payload.input.gatePass, payload.input.id);
        return payload.input.id;
      }
      return 99;
    }
    if (command === "save_attendance") {
      const date = String(payload.date || "");
      if (db.prepare("SELECT date(?) AS d").get(date).d !== date) throw new Error("Enter a valid attendance date.");
      const records = payload.records || [];
      if (!records.length) throw new Error("Add an active employee before saving attendance.");
      for (const record of records) {
        if (!["PRESENT", "HALF_DAY", "OVERTIME", "ABSENT", "LEAVE"].includes(record.status)) {
          throw new Error("Choose a valid attendance status.");
        }
        const minutes = record.status === "ABSENT" || record.status === "LEAVE" ? 0 : Number(record.minutes);
        if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) throw new Error("Hours must be between 0 and 24.");
        const employee = db.prepare("SELECT hourly_rate_paise FROM employees WHERE id=? AND status='ACTIVE'").get(record.employeeId);
        if (!employee) throw new Error("Attendance can be saved only for an active employee.");
        const wage = Math.trunc((minutes * employee.hourly_rate_paise + 30) / 60);
        db.prepare(
          `INSERT INTO attendance(employee_id, date, status, minutes, wage_paise, notes)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(employee_id, date) DO UPDATE SET
             status=excluded.status, minutes=excluded.minutes, wage_paise=excluded.wage_paise, notes=excluded.notes`,
        ).run(record.employeeId, date, record.status, minutes, wage, String(record.notes || "").trim());
      }
      return null;
    }
    if (command !== "plugin:sql|select" && command !== "plugin:sql|execute") throw new Error(`Unknown test IPC: ${command}`);
    const statement = db.prepare(payload.query);
    const values = Object.fromEntries([...new Set(payload.query.match(/\$\d+/g) || [])]
      .map((key) => [key, payload.values[Number(key.slice(1)) - 1]]));
    if (command === "plugin:sql|select") return statement.all(values);
    const result = statement.run(values);
    return [result.changes, result.lastInsertRowid];
  });
  await page.addInitScript(() => { window.__TAURI_INTERNALS__ = { invoke: window.testInvoke }; });
  page.once("close", () => db.close());
  return { db, saves };
}

test.use({ viewport: { width: 1360, height: 860 } });

test("first run saves the profile and PINs, then settings adds and renames a document type", async ({ page }) => {
  const { db } = await fixture(page, { onboarded: false });
  await page.goto(baseURL);
  await expect(page.getByRole("heading", { name: "Welcome to Vishwakarma" })).toBeVisible();
  await page.getByRole("button", { name: "Review existing workshop" }).click();
  await expect(page.getByRole("heading", { name: "Set up your desk" })).toBeVisible();
  await page.getByLabel("Organization name").fill("Sample Engineering");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Bank and branch").fill("Sample Test Bank");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Shared PIN").fill("TEST1");
  await page.getByLabel("Owner PIN").fill("TEST2");
  await page.getByRole("button", { name: "Open the books" }).click();
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
  expect(db.prepare("SELECT onboarded FROM settings").get().onboarded).toBe(1);
  expect(db.prepare("SELECT legal_name,bank_name FROM shop_profile").get()).toMatchObject({
    legal_name: "Sample Engineering", bank_name: "Sample Test Bank",
  });
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("New type name").fill("Sample Receipt");
  await page.getByRole("button", { name: "Add type" }).click();
  const row = page.getByRole("listitem").filter({ hasText: "Sample Receipt" });
  await expect(row).toBeVisible();
  await row.getByRole("button").click();
  await page.getByLabel("Rename type").fill("Sample Shop Receipt");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByText("Sample Shop Receipt", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Organization name")).toHaveValue("Sample Engineering");
  await page.getByRole("button", { name: "Back up now" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved to /tmp/Vishwakarma_2026-12-21.db" })).toBeVisible();
  expect(db.prepare("SELECT count(*) AS n FROM parties").get().n).toBe(1);
  await page.getByRole("button", { name: "Show welcome screen" }).click();
  await expect(page.getByRole("heading", { name: "Welcome to Vishwakarma" })).toBeVisible();
  await page.getByRole("button", { name: "Back to the desk" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  expect(db.prepare("SELECT onboarded FROM settings").get().onboarded).toBe(1);
  expect(db.prepare("SELECT count(*) AS n FROM parties").get().n).toBe(1);
});

test("both directions have pencil actions; the prefilled editor has a visible calendar and a scrollable white picker", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { db, saves } = await fixture(page);
  await page.goto(`${baseURL}/challans`);
  await expect(page.locator(".table-scroll")).toHaveCSS("height", "352px");
  await expect(page.getByRole("columnheader", { name: "No." })).toHaveCSS("left", "0px");
  await expect(page.getByRole("columnheader", { name: "Actions" })).toHaveCSS("right", "0px");
  await expect(page.getByRole("link", { name: "Edit challan 370" })).toBeVisible();
  await page.getByRole("link", { name: "Edit challan 491" }).click();
  await expect(page.getByRole("heading", { name: "Edit challan 491" })).toBeVisible();
  await expect(page.getByLabel("Gate pass")).toHaveValue("TEST-GP-42");
  await expect(page.getByLabel("PO no.")).toHaveValue("TEST-PO");
  await expect(page.getByLabel("Quantity on line 1")).toHaveValue("10");
  await page.getByRole("button", { name: "Open date calendar" }).click();
  const calendar = page.locator(".date-popover");
  await expect(calendar).toBeVisible();
  const dateBounds = await calendar.boundingBox();
  expect(dateBounds.y + dateBounds.height).toBeLessThanOrEqual(860);
  await page.keyboard.press("Escape");
  await page.getByLabel("Gate pass").fill("TEST-EDIT");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Challans", exact: true })).toBeVisible();
  expect(saves[0]).toMatchObject({ id: 1, gatePass: "TEST-EDIT", lines: [{ id: 20, qtyMilli: 10000 }] });
  await page.getByRole("link", { name: "New challan" }).click();
  const picker = page.getByRole("combobox", { name: "Item on line 1" });
  await picker.fill("bearing");
  await expect(page.getByRole("option", { name: "Test Bearing" })).toBeVisible();
  const menu = page.locator(".pick-menu");
  const bounds = await menu.boundingBox();
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(860);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(picker).toHaveCSS("background-color", "rgb(255, 255, 255)");
  const bearing = page.getByRole("option", { name: "Test Bearing" });
  const bearingId = await bearing.getAttribute("id");
  await expect(picker).toHaveAttribute("aria-activedescendant", bearingId);
  await picker.press("ArrowDown");
  await expect(picker).toHaveAttribute("aria-activedescendant", await page.getByRole("option", { name: "Add “bearing”" }).getAttribute("id"));
  await picker.press("ArrowUp");
  await expect(picker).toHaveAttribute("aria-activedescendant", await bearing.getAttribute("id"));
  await picker.press("Enter");
  expect(errors).toEqual([]);
  await expect(page.getByLabel("Rate in rupees on line 1")).toHaveValue("12.99");
  await expect(picker).toHaveValue("Test Bearing");
  await page.getByRole("button", { name: "Add line" }).click();
  const nextPicker = page.getByRole("combobox", { name: "Item on line 2" });
  await nextPicker.fill("Fixture Washer");
  await page.getByRole("option", { name: "Add “Fixture Washer”" }).click();
  await expect(nextPicker).toHaveValue("Fixture Washer");
  expect(db.prepare("SELECT count(*) AS n FROM item_catalog WHERE name = ?").get("Fixture Washer").n).toBe(1);
});

test("typed challan item text is kept on save without a catalog click", async ({ page }) => {
  const { db, saves } = await fixture(page);
  await page.goto(`${baseURL}/challan`);
  await expect(page.getByRole("heading", { name: "New challan" })).toBeVisible();
  const party = page.getByRole("combobox", { name: "Party" });
  await party.fill("Sample Fabrication");
  await page.getByRole("option", { name: "Sample Fabrication" }).click();
  const item = page.getByRole("combobox", { name: "Item on line 1" });
  const typed = "RAHUL PISTON repair 1A-01 FLANCH AND THREAD REPAIR";
  await item.fill(typed);
  await page.getByLabel("Quantity on line 1").fill("5");
  await page.getByRole("button", { name: "Save challan" }).click();
  await expect(page.getByRole("heading", { name: "Challans", exact: true })).toBeVisible();
  expect(saves[0].lines).toMatchObject([{ description: typed, qtyMilli: 5000, item_id: null }]);
  expect(db.prepare("SELECT count(*) AS n FROM item_catalog WHERE name = ?").get(typed).n).toBe(0);
});

test("typed exact catalog item name is selected on save", async ({ page }) => {
  const { saves } = await fixture(page);
  await page.goto(`${baseURL}/challan`);
  const party = page.getByRole("combobox", { name: "Party" });
  await party.fill("Sample Fabrication");
  await page.getByRole("option", { name: "Sample Fabrication" }).click();
  await page.getByRole("combobox", { name: "Item on line 1" }).fill("Test Bearing");
  await page.getByLabel("Quantity on line 1").fill("2");
  await page.getByRole("button", { name: "Save challan" }).click();
  await expect(page.getByRole("heading", { name: "Challans", exact: true })).toBeVisible();
  expect(saves[0].lines).toMatchObject([{ description: "Test Bearing", qtyMilli: 2000, item_id: 11 }]);
});

test("a returned challan becomes a pending bill and keeps its quantity", async ({ page }) => {
  const { db } = await fixture(page);
  db.prepare("UPDATE challans SET status='RETURNED' WHERE id=1").run();
  db.prepare("UPDATE challan_lines SET bal_qty_milli=0 WHERE challan_id=1").run();
  await page.goto(`${baseURL}/challans?dir=INWARD&status=BILL`);
  await page.getByRole("cell", { name: "491", exact: true }).click();
  await page.getByRole("link", { name: "Create bill" }).click();
  await expect(page.getByRole("heading", { name: "Create bill" })).toBeVisible();
  await expect(page.getByLabel("Include challan 491")).toBeChecked();
  await expect(page.getByText("bill 137")).toBeVisible();
  await expect(page.getByText("CGST", { exact: false }).first()).toBeVisible();
  await page.getByRole("button", { name: "Save bill" }).click();
  await expect(page.getByRole("heading", { name: "Tax invoice 137" })).toBeVisible();
  await expect(page.getByRole("article", { name: "Invoice 137" }).getByText(/CGST/)).toBeVisible();
  const challan = db.prepare("SELECT status FROM challans WHERE id=1").get();
  const line = db.prepare("SELECT qty_milli, bal_qty_milli FROM challan_lines WHERE challan_id=1").get();
  const bill = db.prepare("SELECT payment_status, taxable_paise, grand_paise FROM invoices WHERE invoice_no='137'").get();
  expect(challan.status).toBe("RETURNED");
  expect(line).toEqual({ qty_milli: 10000, bal_qty_milli: 0 });
  expect(bill).toEqual({ payment_status: "PENDING", taxable_paise: 130000, grand_paise: 153400 });
  expect(db.prepare("SELECT count(*) AS n FROM invoice_payments").get().n).toBe(0);
});

test("table search filters challans, and delete removes an outward return", async ({ page }) => {
  const { db } = await fixture(page);
  await page.goto(`${baseURL}/challans`);
  const search = page.getByLabel("Search this table");
  await search.fill("370");
  await expect(page.getByRole("link", { name: "Edit challan 370" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit challan 491" })).toHaveCount(0);
  await expect(page.getByText("1 of 2 rows")).toBeVisible();
  await search.fill("");
  await page.getByRole("button", { name: "Delete challan 370" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete challan" });
  await dialog.getByRole("button", { name: "Delete challan", exact: true }).click();
  await expect(page.getByRole("link", { name: "Edit challan 370" })).toHaveCount(0);
  expect(db.prepare("SELECT count(*) AS n FROM challans WHERE id=2").get().n).toBe(0);
  expect(db.prepare("SELECT count(*) AS n FROM challans WHERE id=1").get().n).toBe(1);
});

test("dashboard queue is a sortable table with a visible page size and squared chips", async ({ page }) => {
  const { db } = await fixture(page);
  db.exec(`
    INSERT INTO challans(id,challan_no,direction,date,gate_pass_no,doc_type,party_id,status,reference_challan_id,po_no) VALUES
      (3,'100','INWARD','2026-01-02','OLD-GP','RECEIVED FOR REPAIR',1,'OPEN',NULL,'');
    INSERT INTO challan_lines(id,challan_id,item_id,description,qty_milli,bal_qty_milli,rate_paise,ref_line_id) VALUES
      (22,3,10,'Old shaft',2000,2000,1000,NULL);
  `);
  await page.goto(baseURL);
  await expect(page.getByRole("heading", { name: "Waiting longest" })).toBeVisible();
  await expect(page.getByText("Bills by month")).toHaveCount(0);
  const size = page.getByLabel("Rows per page");
  await expect(size).toHaveValue("10");
  const chip = page.locator("table .chip").first();
  await expect(chip).toHaveCSS("border-radius", "6px");
  await expect(chip).toHaveCSS("padding-top", "4px");
  await expect(chip).toHaveCSS("padding-left", "8px");
  const colors = await chip.evaluate((node) => {
    const style = getComputedStyle(node);
    return { background: style.backgroundColor, text: style.color };
  });
  expect(colors.background).not.toBe(colors.text);
  const numbers = () => page.locator("table.data tbody tr td.mono").allTextContents();
  const sorter = page.locator("th .sort .sorter").first();
  await expect(sorter).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(sorter.locator("svg")).toHaveCount(1);
  await expect(sorter).toHaveCSS("width", "14px");
  await expect.poll(numbers).toEqual(["100", "491"]);
  await page.getByRole("columnheader", { name: "No." }).getByRole("button").click();
  await page.getByRole("columnheader", { name: "No." }).getByRole("button").click();
  await expect.poll(numbers).toEqual(["491", "100"]);
});

test("global search finds records from the dashboard, opens the invoice, and prints non-overlapping metadata", async ({ page }) => {
  await fixture(page);
  await page.goto(baseURL);
  await page.getByRole("button", { name: /Search the workspace/ }).click();
  const search = page.getByRole("textbox", { name: "Search records" });
  await search.fill("TEST-GP-42");
  await expect(page.getByRole("button", { name: /INWARD 491/ })).toBeVisible();
  await search.fill("Test Drive Shaft");
  await expect(page.getByRole("button", { name: /Test Drive Shaft/ }).last()).toBeVisible();
  await search.fill("invoice 136");
  await expect(page.getByRole("button", { name: /Invoice 136/ })).toBeVisible();
  await search.press("Enter");
  const bill = page.getByRole("article", { name: "Invoice 136" });
  await expect(bill).toBeVisible();
  await expect(bill.getByText(/CGST/)).toBeVisible();
  await expect(bill.getByRole("img", { name: "Scan to pay with UPI" })).toBeVisible();
  const metadata = bill.getByRole("region", { name: "Customer details" });
  const assertLayout = async () => {
    const [card, table] = await Promise.all([metadata.boundingBox(), bill.getByRole("table", { name: "Invoice line items" }).boundingBox()]);
    expect(card.height).toBeGreaterThan(55);
    expect(card.y + card.height).toBeLessThanOrEqual(table.y);
  };
  await assertLayout();
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("button", { name: "Print invoice" })).toBeHidden();
  await assertLayout();
  await page.emulateMedia({ media: "screen" });
  await page.getByRole("button", { name: /Search the workspace/ }).click();
  await search.fill("Sample Fabrication");
  await page.getByRole("button", { name: /^Sample Fabrication/ }).click();
  await expect(page.getByRole("dialog", { name: "Party details" }).getByLabel("Name")).toHaveValue("Sample Fabrication");
});

test("a challan prints on the invoice sheet, and the ledger lists its return and bill", async ({ page }) => {
  const { db } = await fixture(page);
  db.prepare("UPDATE challans SET status='RETURNED' WHERE id=1").run();
  db.prepare("INSERT INTO invoice_challans(invoice_id, challan_id) VALUES (1, 1)").run();
  await page.goto(`${baseURL}/challans`);
  await page.getByRole("cell", { name: "491", exact: true }).click();
  await page.getByRole("link", { name: "Print challan" }).click();
  const sheet = page.getByRole("article", { name: "Challan 491 Original copy" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText("Sample Fabrication")).toBeVisible();
  await expect(sheet.getByText("Test Drive Shaft")).toBeVisible();
  await expect(page.getByRole("article", { name: "Challan 491 Duplicate copy" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Print challan" })).toBeVisible();
  await page.goto(`${baseURL}/ledger`);
  await expect(page.getByRole("heading", { name: "Ledger" })).toBeVisible();
  await expect(page.getByRole("link", { name: "491" })).toBeVisible();
  await expect(page.getByText("370", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "136" }).click();
  await expect(page.getByRole("heading", { name: "Tax invoice 136" })).toBeVisible();
});

test("deleting a bill removes its receipts and leaves the challan", async ({ page }) => {
  const { db } = await fixture(page);
  db.prepare("INSERT INTO invoice_challans(invoice_id, challan_id) VALUES (1, 1)").run();
  db.prepare("INSERT INTO invoice_payments(invoice_id, amount_paise, paid_on) VALUES (1, 10000, '2026-12-09')").run();
  await page.goto(`${baseURL}/bills`);
  await page.getByRole("button", { name: "Delete bill 136" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete bill" });
  await dialog.getByRole("button", { name: "Delete bill", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit payment for invoice 136" })).toHaveCount(0);
  expect(db.prepare("SELECT count(*) AS n FROM invoices").get().n).toBe(0);
  expect(db.prepare("SELECT count(*) AS n FROM invoice_lines").get().n).toBe(0);
  expect(db.prepare("SELECT count(*) AS n FROM invoice_payments").get().n).toBe(0);
  expect(db.prepare("SELECT status FROM challans WHERE id=1").get().status).toBe("PARTIAL");
  expect(db.prepare("SELECT bal_qty_milli FROM challan_lines WHERE id=20").get().bal_qty_milli).toBe(6000);
});

test("a partial bill payment keeps the invoice total and uses the shared pager", async ({ page }) => {
  await fixture(page);
  await page.goto(`${baseURL}/bills`);
  await expect(page.getByLabel("Rows per page")).toHaveValue("10");
  await expect(page.getByRole("button", { name: "First page" })).toBeVisible();
  await page.getByRole("button", { name: "Edit payment for invoice 136" }).click();
  const dialog = page.getByRole("dialog", { name: "Bill payment" });
  await dialog.getByLabel("Payment").selectOption("PARTIAL");
  await dialog.getByLabel("Amount received now").fill("100");
  await dialog.getByRole("button", { name: "Save payment" }).click();
  await expect(page.getByText("Partial", { exact: true })).toBeVisible();
  await expect(page.getByText("₹1,434.00")).toBeVisible();
  await expect(page.getByText("₹1,534.00")).toBeVisible();
});

test("owner PIN replaces both PINs, and forgetting it returns to PIN setup", async ({ page }) => {
  const { db } = await fixture(page);
  const hash = (pin) => createHash("sha256").update(`vishwakarma:${pin}`).digest("hex");
  db.prepare("UPDATE settings SET operator_pin_hash=?, owner_pin_hash=?").run(hash("TEST1"), hash("TEST2"));
  await page.goto(`${baseURL}/settings`);
  const toolbar = page.locator(".toolbar");
  const before = await toolbar.boundingBox();
  await page.locator(".page").evaluate((node) => { node.scrollTop = node.scrollHeight; });
  expect((await toolbar.boundingBox()).y).toBe(before.y);
  await page.getByLabel("Current owner PIN").fill("NOPE");
  await page.getByLabel("New shared PIN").fill("NEW1");
  await page.getByLabel("New owner PIN").fill("NEW2");
  await page.getByRole("button", { name: "Replace PINs" }).click();
  await expect(page.getByRole("alert")).toHaveText("That owner PIN does not match.");
  await page.getByLabel("Current owner PIN").fill("TEST2");
  await page.getByRole("button", { name: "Replace PINs" }).click();
  await expect(page.getByText("Both PINs were replaced.")).toBeVisible();
  expect(db.prepare("SELECT owner_pin_hash FROM settings").get().owner_pin_hash).toBe(hash("NEW2"));
  await page.getByRole("button", { name: "I forgot the owner PIN" }).click();
  await page.getByRole("button", { name: "Clear PINs" }).click();
  await expect(page.getByRole("heading", { name: "Choose new PINs" })).toBeVisible();
  expect(db.prepare("SELECT operator_pin_hash, owner_pin_hash FROM settings").get()).toEqual({
    operator_pin_hash: null,
    owner_pin_hash: null,
  });
  expect(db.prepare("SELECT COUNT(*) AS n FROM parties").get().n).toBe(1);
});

test("excel export follows the lists, and a bill date change leaves the rest", async ({ page }) => {
  const { db } = await fixture(page);
  db.prepare("INSERT INTO invoice_payments(invoice_id, amount_paise, paid_on) VALUES (1, 5000, '2026-12-09')").run();
  await page.goto(`${baseURL}/challans`);
  await expect(page.getByRole("cell", { name: "491", exact: true })).toBeVisible();
  const challanDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Excel" }).click();
  const challanFile = await challanDownload;
  expect(challanFile.suggestedFilename()).toMatch(/^Challan_Register_\d{4}-\d{2}-\d{2}\.xlsx$/);
  const challanBook = XLSX.read(readFileSync(await challanFile.path()), { cellNF: true });
  const challanSheet = challanBook.Sheets.Challans;
  const challanCsv = XLSX.utils.sheet_to_csv(challanSheet);
  expect(challanCsv).toContain("Test Drive Shaft");
  expect(challanCsv).toContain("491");
  expect(challanCsv).toContain("370");
  expect(challanSheet.O2).toMatchObject({ t: "n", v: 130, z: "0.00" });
  expect([challanSheet.P2, challanSheet.P3]).toEqual(expect.arrayContaining([
    expect.objectContaining({ t: "n", v: 1300, z: "0.00" }),
  ]));
  await page.getByRole("link", { name: "Inward", exact: true }).click();
  const inwardDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Excel" }).click();
  const inwardBook = XLSX.read(readFileSync(await (await inwardDownload).path()), { cellNF: true });
  const inwardCsv = XLSX.utils.sheet_to_csv(inwardBook.Sheets.Challans);
  expect(inwardCsv).toContain("491");
  expect(inwardCsv).not.toContain("370");

  await page.goto(`${baseURL}/bills`);
  await expect(page.getByRole("cell", { name: "136", exact: true })).toBeVisible();
  const billDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Excel" }).click();
  const billFile = await billDownload;
  expect(billFile.suggestedFilename()).toMatch(/^Bills_\d{4}-\d{2}-\d{2}\.xlsx$/);
  const billSheet = XLSX.read(readFileSync(await billFile.path()), { cellNF: true }).Sheets.Bills;
  const billCsv = XLSX.utils.sheet_to_csv(billSheet);
  expect(billCsv).toContain("136");
  expect(billSheet.F2).toMatchObject({ t: "n", v: 1534, z: "0.00" });
  expect(billSheet.G2).toMatchObject({ t: "n", v: 50, z: "0.00" });
  await page.getByRole("button", { name: "Change date for invoice 136" }).click();
  await page.getByRole("textbox", { name: "Bill date" }).fill("2026-11-02");
  await page.getByRole("button", { name: "Save date" }).click();
  await expect(page.getByRole("cell", { name: "2 Nov 2026" })).toBeVisible();
  expect(db.prepare("SELECT invoice_no, date, grand_paise, payment_status FROM invoices WHERE id=1").get()).toEqual({
    invoice_no: "136", date: "2026-11-02", grand_paise: 153400, payment_status: "PENDING",
  });
  expect(db.prepare("SELECT count(*) AS n FROM invoice_lines WHERE invoice_id=1").get().n).toBe(1);
  expect(db.prepare("SELECT amount_paise, paid_on FROM invoice_payments WHERE invoice_id=1").get()).toEqual({
    amount_paise: 5000, paid_on: "2026-12-09",
  });
  await page.getByRole("cell", { name: "136", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Tax invoice 136" })).toBeVisible();
  const sheet = page.getByRole("article", { name: "Invoice 136" });
  await expect(sheet.getByText("2 Nov 2026")).toBeVisible();
  await page.getByRole("textbox", { name: "Bill date" }).fill("2026-10-15");
  await page.getByRole("button", { name: "Save date" }).click();
  await expect(sheet.getByText("15 Oct 2026")).toBeVisible();
  expect(db.prepare("SELECT invoice_no, date, grand_paise, payment_status FROM invoices WHERE id=1").get()).toEqual({
    invoice_no: "136", date: "2026-10-15", grand_paise: 153400, payment_status: "PENDING",
  });
  expect(db.prepare("SELECT count(*) AS n FROM invoice_lines WHERE invoice_id=1").get().n).toBe(1);
  expect(db.prepare("SELECT amount_paise, paid_on FROM invoice_payments WHERE invoice_id=1").get()).toEqual({
    amount_paise: 5000, paid_on: "2026-12-09",
  });
});

test("cash book keeps expenses, extra income, and enquiries apart from the bills", async ({ page }) => {
  const { db } = await fixture(page);
  await page.goto(`${baseURL}/cash`);
  await expect(page.getByRole("heading", { name: "Cash book" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Cash book" })).toBeVisible();
  await page.getByRole("button", { name: "All dates" }).click();
  await page.getByRole("button", { name: "Add expense" }).click();
  await page.getByLabel("Date").fill("2026-12-21");
  await page.getByLabel("Amount").fill("250");
  await page.getByLabel("Paid to").fill("Sample Vendor");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: "Sample Vendor" })).toBeVisible();
  expect(db.prepare("SELECT amount_paise, vendor_name FROM expenses").get()).toEqual({
    amount_paise: 25000, vendor_name: "Sample Vendor",
  });

  await page.getByRole("button", { name: "Extra income" }).click();
  await page.getByRole("button", { name: "Add income" }).click();
  await page.getByLabel("Date").fill("2026-12-21");
  await page.getByLabel("Amount").fill("100");
  await page.getByLabel("Received from").fill("Scrap buyer");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: "Scrap buyer" })).toBeVisible();
  expect(db.prepare("SELECT amount_paise FROM extra_incomes").get().amount_paise).toBe(10000);

  await page.getByRole("button", { name: "Enquiries" }).click();
  await page.getByRole("button", { name: "Add enquiry" }).click();
  await page.getByLabel("Date").fill("2026-12-21");
  await page.getByLabel("Party").fill("Walk-in");
  await page.getByLabel("Work").fill("Gate repair");
  await page.getByLabel("Deal amount").fill("1000");
  await page.getByLabel("Advance").fill("200");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: "Walk-in", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "₹800.00" })).toBeVisible();
  expect(db.prepare("SELECT deal_paise, advance_paise, remaining_paise FROM work_enquiries").get()).toEqual({
    deal_paise: 100000, advance_paise: 20000, remaining_paise: 80000,
  });
  await expect(page.locator(".card").filter({ hasText: "GST bills" })).toContainText("₹1,534");
  await expect(page.locator(".card").filter({ hasText: "Net" })).toContainText("₹1,384");
  expect(db.prepare("SELECT invoice_no, grand_paise FROM invoices WHERE id=1").get()).toEqual({
    invoice_no: "136", grand_paise: 153400,
  });
  expect(db.prepare("SELECT count(*) AS n FROM challans").get().n).toBe(2);
});

test("attendance saves the day wage and keeps it after the hourly rate changes", async ({ page }) => {
  const { db } = await fixture(page);
  await page.goto(`${baseURL}/attendance`);
  await expect(page.getByRole("heading", { name: "Attendance" })).toBeVisible();
  await expect(page.getByText("Add an employee on the Staff tab before marking attendance.")).toBeVisible();
  await page.getByRole("button", { name: "Staff" }).click();
  await page.getByRole("button", { name: "Add employee" }).click();
  await page.getByLabel("Name").fill("Ravi");
  await page.getByLabel("Hourly rate").fill("100");
  await page.getByLabel("Shift hours").fill("8");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: "Ravi", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Day" }).click();
  await page.getByLabel("Attendance date").fill("2026-12-21");
  await expect(page.getByRole("cell", { name: "Ravi", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save day" }).click();
  await expect(page.getByRole("status")).toHaveText("Attendance saved.");
  expect(db.prepare("SELECT status, minutes, wage_paise FROM attendance").get()).toEqual({
    status: "PRESENT", minutes: 480, wage_paise: 80000,
  });
  await page.getByRole("button", { name: "Month" }).click();
  await page.getByLabel("Attendance month").fill("2026-12");
  await expect(page.getByRole("cell", { name: "₹800.00" })).toBeVisible();
  await page.getByRole("button", { name: "Staff" }).click();
  await page.getByRole("cell", { name: "Ravi", exact: true }).click();
  await page.getByLabel("Hourly rate").fill("200");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: "₹200.00" })).toBeVisible();
  expect(db.prepare("SELECT hourly_rate_paise FROM employees WHERE name='Ravi'").get().hourly_rate_paise).toBe(20000);
  expect(db.prepare("SELECT wage_paise FROM attendance").get().wage_paise).toBe(80000);
  await page.getByRole("button", { name: "Month" }).click();
  await expect(page.getByRole("cell", { name: "₹800.00" })).toBeVisible();
  await page.getByRole("button", { name: "Staff" }).click();
  await page.getByRole("button", { name: "Delete Ravi" }).click();
  await expect(page.getByRole("alert")).toHaveText("This person has attendance. Mark them inactive instead.");
  expect(db.prepare("SELECT count(*) AS n FROM employees").get().n).toBe(1);
  expect(db.prepare("SELECT count(*) AS n FROM challans").get().n).toBe(2);
});

test("restore from backup asks for the owner PIN and leaves the books until it succeeds", async ({ page }) => {
  const { db } = await fixture(page);
  const hash = (pin) => createHash("sha256").update(`vishwakarma:${pin}`).digest("hex");
  db.prepare("UPDATE settings SET operator_pin_hash=?, owner_pin_hash=?").run(hash("TEST1"), hash("TEST2"));
  await page.goto(`${baseURL}/settings`);
  await page.getByRole("button", { name: "Restore from backup" }).click();
  await page.getByLabel("Owner PIN to restore").fill("NOPE");
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("That owner PIN does not match.");
  await page.getByLabel("Owner PIN to restore").fill("TEST2");
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Restored from /tmp/Vishwakarma_2026-12-21.db" })).toBeVisible();
  expect(db.prepare("SELECT count(*) AS n FROM parties").get().n).toBe(1);
  expect(db.prepare("SELECT count(*) AS n FROM challans").get().n).toBe(2);
  expect(db.prepare("SELECT invoice_no FROM invoices WHERE id=1").get().invoice_no).toBe("136");
});

test("the shop name stays fully visible in the sidebar", async ({ page }) => {
  const { db } = await fixture(page);
  db.prepare("UPDATE shop_profile SET legal_name=?").run("VISHWAKARMA ENGINEERS");
  await page.goto(baseURL);
  const name = page.locator(".brand-lockup strong");
  await expect(name).toHaveText("VISHWAKARMA ENGINEERS");
  const box = await page.evaluate(() => {
    const title = document.querySelector(".brand-lockup strong");
    const brand = document.querySelector(".brand-lockup");
    const search = document.querySelector(".search-trigger");
    const lights = document.querySelector(".lights");
    const titleBox = title.getBoundingClientRect();
    const brandBox = brand.getBoundingClientRect();
    const searchBox = search.getBoundingClientRect();
    return {
      clipped: title.scrollWidth > title.clientWidth + 1 && getComputedStyle(title).whiteSpace === "nowrap",
      brandMid: brandBox.top + brandBox.height / 2,
      searchMid: searchBox.top + searchBox.height / 2,
      titleTop: titleBox.top,
      lightsBottom: lights ? lights.getBoundingClientRect().bottom : 0,
      lightsBorder: lights ? getComputedStyle(lights).borderBottomWidth : "0px",
    };
  });
  expect(box.clipped).toBe(false);
  expect(Math.abs(box.brandMid - box.searchMid)).toBeLessThan(2);
  expect(box.titleTop).toBeGreaterThanOrEqual(box.lightsBottom);
  expect(box.lightsBorder).toBe("1px");
  await expect(page.locator(".brand-lockup img")).toHaveAttribute("src", "/app-icon.svg");
});
