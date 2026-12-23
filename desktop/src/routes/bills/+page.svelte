<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { downloadWorkbook, stamp } from "$lib/csv";
  import DataTable from "$lib/components/DataTable.svelte";
  import { desk } from "$lib/desk.svelte";
  import { prettyDate, rupees } from "$lib/money";
  import { deleteInvoice, loadInvoicePayments, loadInvoices, loadStats, saveInvoicePayment, updateInvoiceDate } from "$lib/queries";
  import type { Invoice, InvoicePayment, PayStatus } from "$lib/types";

  let rows = $state<Invoice[]>([]);
  let editing = $state<Invoice | null>(null);
  let receipts = $state<InvoicePayment[]>([]);
  let status = $state<PayStatus>("PENDING");
  let amount = $state("");
  let paidOn = $state(today());
  let saving = $state(false);
  let removing = $state<Invoice | null>(null);
  let deleting = $state(false);
  let deleteError = $state("");
  let dating = $state<Invoice | null>(null);
  let billDate = $state("");
  let savingDate = $state(false);
  let dateError = $state("");
  let exportError = $state("");
  let saved = $state("");
  let error = $state("");

  const pay = $derived(page.url.searchParams.get("pay") || "");
  const received = $derived(receipts.reduce((sum, row) => sum + row.amount_paise, 0));
  const balance = $derived(editing ? Math.max(0, editing.grand_paise - received) : 0);

  function today() {
    return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  }

  async function reload() {
    rows = await loadInvoices("", pay);
    const stats = await loadStats();
    desk.pendingPaise = stats.pending_paise;
    desk.invoices = stats.invoices;
  }

  function openDate(row: Record<string, unknown>) {
    const bill = row as unknown as Invoice;
    dating = bill;
    billDate = bill.date.slice(0, 10);
    dateError = "";
  }

  async function saveDate(event: SubmitEvent) {
    event.preventDefault();
    if (!dating || savingDate) return;
    savingDate = true;
    dateError = "";
    try {
      await updateInvoiceDate(dating.id, billDate);
      dating = null;
      await reload();
    } catch (cause) {
      dateError = typeof cause === "string" && cause.trim() ? cause : cause instanceof Error ? cause.message : "The bill date could not be saved.";
    } finally {
      savingDate = false;
    }
  }

  async function exportBills() {
    exportError = "";
    saved = "";
    try {
      const bills = await loadInvoices("", pay);
      if (!bills.length) {
        exportError = "Nothing to export.";
        return;
      }
      const statusLabel: Record<string, string> = { PENDING: "Pending", PARTIAL: "Partial", PAID: "Paid" };
      const path = await downloadWorkbook(`Bills_${stamp()}.xlsx`, "Bills", [
        "Invoice", "Date", "Party", "Taxable", "Tax", "Total", "Received", "Due", "Status",
      ], bills.map((bill) => {
        const received = bill.received_paise ?? 0;
        return [
          bill.invoice_no,
          bill.date,
          bill.party_name || "",
          bill.taxable_paise / 100,
          bill.tax_paise / 100,
          bill.grand_paise / 100,
          received / 100,
          Math.max(0, bill.grand_paise - received) / 100,
          statusLabel[bill.payment_status] ?? bill.payment_status,
        ];
      }));
      saved = path ? `Saved to ${path}` : "";
    } catch (cause) {
      exportError = typeof cause === "string" && cause.trim() ? cause : cause instanceof Error ? cause.message : "The bills could not be exported.";
    }
  }

  function askDelete(row: Record<string, unknown>) {
    removing = row as unknown as Invoice;
    deleteError = "";
  }

  async function confirmDelete() {
    if (!removing || deleting) return;
    deleting = true;
    deleteError = "";
    try {
      await deleteInvoice(removing.id);
      removing = null;
      await reload();
    } catch (cause) {
      deleteError = typeof cause === "string" && cause.trim() ? cause : cause instanceof Error ? cause.message : "The bill could not be deleted.";
    } finally {
      deleting = false;
    }
  }

  $effect(() => {
    let active = true;
    loadInvoices("", pay).then((data) => { if (active) rows = data; });
    return () => { active = false; };
  });

  const columns = [
    { key: "invoice_no", header: "Invoice", mono: true, sort: "number" as const },
    { key: "party_name", header: "Party", clip: true },
    { key: "when", header: "Date", sortKey: "date" },
    { key: "grand", header: "Total", align: "right" as const, mono: true, sortKey: "grand_paise", sort: "number" as const },
    { key: "due", header: "Due", align: "right" as const, mono: true, sortKey: "due_paise", sort: "number" as const },
    { key: "payment_status", header: "Status", chip: true },
  ];
  const view = $derived(
    rows.map((row) => ({
      ...row,
      party_name: row.party_name || "",
      when: prettyDate(row.date),
      grand: rupees(row.grand_paise),
      due_paise: Math.max(0, row.grand_paise - (row.received_paise ?? 0)),
      due: rupees(Math.max(0, row.grand_paise - (row.received_paise ?? 0))),
    })),
  );

  async function openPayment(row: Record<string, unknown>) {
    const bill = row as unknown as Invoice;
    editing = bill;
    status = (bill.payment_status === "PAID" || bill.payment_status === "PARTIAL" ? bill.payment_status : "PENDING");
    amount = "";
    paidOn = bill.payment_date || today();
    error = "";
    receipts = await loadInvoicePayments(bill.id);
  }

  function close() {
    if (saving) return;
    editing = null;
    receipts = [];
    error = "";
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!editing || saving) return;
    error = "";
    const amountPaise = Math.round(Number(amount || 0) * 100);
    saving = true;
    try {
      await saveInvoicePayment({
        invoiceId: editing.id,
        status,
        amountPaise: status === "PARTIAL" ? amountPaise : undefined,
        paidOn,
      });
      editing = null;
      receipts = [];
      await reload();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "The payment could not be saved.";
    } finally {
      saving = false;
    }
  }
</script>

<div class="page-head">
  <div>
    <h1>Bills</h1>
    <p class="lead">{pay === "PENDING" ? "Unpaid invoices." : "All tax invoices."} Click a row for the print preview.</p>
  </div>
  <div class="head-actions">
    <button class="btn" type="button" onclick={exportBills}>Export Excel</button>
    <a class="btn" href="/challans?dir=INWARD&status=BILL">Ready to bill</a>
    <a class="btn" href={pay ? "/bills" : "/bills?pay=PENDING"}>{pay ? "Show all" : "Unpaid only"}</a>
  </div>
</div>

<DataTable
  {columns}
  rows={view}
  onselect={(row) => goto(`/bills/${(row as unknown as Invoice).id}`)}
  onedit={openPayment}
  editLabel={(row) => `Edit payment for invoice ${row.invoice_no}`}
  ondate={openDate}
  dateLabel={(row) => `Change date for invoice ${row.invoice_no}`}
  ondelete={askDelete}
  deleteLabel={(row) => `Delete bill ${row.invoice_no}`}
/>

{#if exportError}<p class="err" role="alert">{exportError}</p>{/if}
{#if saved}<p class="hint" role="status">{saved}</p>{/if}

{#if dating}
  <div class="modal-back" role="presentation" onclick={() => { if (!savingDate) dating = null; }}>
    <div class="modal" role="dialog" aria-label="Change bill date" tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={(event) => { if (event.key === "Escape" && !savingDate) dating = null; }}>
      <form class="form" onsubmit={saveDate}>
        <h2 class="mono">Invoice {dating.invoice_no}</h2>
        <p class="lead">The invoice number, items, and receipts stay the same.</p>
        <label class="field">Bill date
          <input type="date" bind:value={billDate} required />
        </label>
        {#if dateError}<p class="err" role="alert">{dateError}</p>{/if}
        <div class="form-actions">
          <button class="btn" type="button" disabled={savingDate} onclick={() => (dating = null)}>Cancel</button>
          <button class="btn primary" type="submit" disabled={savingDate}>{savingDate ? "Saving…" : "Save date"}</button>
        </div>
      </form>
    </div>
  </div>
{/if}

{#if removing}
  <div class="modal-back" role="presentation" onclick={() => { if (!deleting) removing = null; }}>
    <div class="modal" role="dialog" aria-label="Delete bill" tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={(event) => { if (event.key === "Escape" && !deleting) removing = null; }}>
      <h2 class="mono">Delete bill {removing.invoice_no}</h2>
      <p>This removes the bill, its items, and its receipts. The challan stays as it is.</p>
      {#if deleteError}<p class="err" role="alert">{deleteError}</p>{/if}
      <div class="form-actions">
        <button class="btn" type="button" disabled={deleting} onclick={() => (removing = null)}>Cancel</button>
        <button class="btn danger" type="button" disabled={deleting} onclick={confirmDelete}>Delete bill</button>
      </div>
    </div>
  </div>
{/if}

{#if editing}
  <div class="modal-back" role="presentation" onclick={close}>
    <div class="modal" role="dialog" aria-label="Bill payment" tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={(event) => { if (event.key === "Escape") close(); }}>
      <form class="form" onsubmit={save}>
        <h2 class="mono">Invoice {editing.invoice_no}</h2>
        <p class="lead">{editing.party_name || "No party"} · {prettyDate(editing.date)}</p>
        <dl class="kv">
          <dt>Bill total</dt><dd>{rupees(editing.grand_paise)}</dd>
          <dt>Received</dt><dd>{rupees(received)}</dd>
          <dt>Still due</dt><dd>{rupees(balance)}</dd>
        </dl>
        {#if receipts.length}
          <ul class="receipts" aria-label="Receipts">
            {#each receipts as receipt (receipt.id)}
              <li><span>{prettyDate(receipt.paid_on)}</span><strong>{rupees(receipt.amount_paise)}</strong></li>
            {/each}
          </ul>
        {/if}
        <label class="field">Payment
          <select bind:value={status}>
            <option value="PENDING">Pending</option>
            <option value="PARTIAL">Partial</option>
            <option value="PAID">Paid</option>
          </select>
        </label>
        {#if status === "PARTIAL"}
          <label class="field">Amount received now
            <input bind:value={amount} inputmode="decimal" required placeholder="0.00" />
          </label>
        {/if}
        {#if status !== "PENDING"}
          <label class="field">Date
            <input type="date" bind:value={paidOn} required />
          </label>
        {/if}
        {#if status === "PENDING" && receipts.length}
          <p class="hint">Saving pending removes the receipts. The bill total stays the same.</p>
        {/if}
        {#if status === "PAID" && balance > 0}
          <p class="hint">The remaining {rupees(balance)} will be recorded as received. The bill total stays the same.</p>
        {/if}
        {#if error}<p class="err" role="alert">{error}</p>{/if}
        <div class="form-actions">
          <button class="btn" type="button" onclick={close} disabled={saving}>Cancel</button>
          <button class="btn primary" type="submit" disabled={saving}>{saving ? "Saving…" : "Save payment"}</button>
        </div>
      </form>
    </div>
  </div>
{/if}

<style>
  .head-actions { display: flex; gap: 8px; }
  .receipts { list-style: none; margin: 8px 0 0; padding: 0; border-top: 1px solid var(--line); }
  .receipts li { display: flex; justify-content: space-between; gap: 12px; padding: 6px 0; border-bottom: 1px solid var(--line); }
</style>
