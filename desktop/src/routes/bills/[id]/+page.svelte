<script lang="ts">
  import { invoke } from "@tauri-apps/api/core";
  import { page } from "$app/state";
  import { inrWords, prettyDate, qty, rupees } from "$lib/money";
  import { loadInvoice, loadInvoiceLines, loadShop, updateInvoiceDate } from "$lib/queries";
  import { isIntraState, splitTax } from "$lib/tax";
  import { qrModules, upiPayLink } from "$lib/upi";
  import type { Invoice, InvoiceLine, ShopProfile, TaxMode } from "$lib/types";

  let invoice = $state<Invoice | null>(null);
  let lines = $state<InvoiceLine[]>([]);
  let shop = $state<ShopProfile | null>(null);
  let mode = $state<TaxMode>("AUTO");
  let loading = $state(true);
  let loadError = $state("");
  let printError = $state("");
  let billDate = $state("");
  let savingDate = $state(false);
  let dateError = $state("");
  let attempt = $state(0);

  const id = $derived(Number(page.params.id));
  const rate = $derived(invoice ? (invoice.gst_rate_bp ?? shop?.default_gst_rate_bp ?? 1800) / 100 : 0);

  $effect(() => load(id, attempt));

  function load(invoiceId: number, _attempt: number) {
    let active = true;
    const valid = Number.isSafeInteger(invoiceId) && invoiceId > 0;
    invoice = null;
    lines = [];
    shop = null;
    mode = "AUTO";
    loadError = "";
    loading = valid;
    if (valid) {
      void Promise.all([loadInvoice(invoiceId), loadInvoiceLines(invoiceId), loadShop()])
        .then(([bill, rows, seller]) => {
          if (!active) return;
          invoice = bill;
          lines = rows;
          shop = seller;
          billDate = bill?.date.slice(0, 10) ?? "";
        })
        .catch((cause) => {
          if (active) loadError = cause instanceof Error ? cause.message : "The invoice could not be opened.";
        })
        .finally(() => {
          if (active) loading = false;
        });
    }
    return () => { active = false; };
  }

  const autoIntra = $derived(
    invoice ? isIntraState(invoice.gst_no || "", invoice.address || "", "AUTO", shop?.gst_state) : true,
  );
  const intra = $derived(mode === "AUTO" ? autoIntra : mode === "CGST_SGST");
  const tax = $derived(
    invoice ? splitTax(invoice.taxable_paise, intra, rate, mode === "AUTO" ? invoice.tax_paise : undefined) : null,
  );
  const total = $derived(mode === "AUTO" ? invoice?.grand_paise ?? 0 : tax?.grandPaise ?? 0);
  const qr = $derived(
    invoice && shop?.upi_id
      ? qrModules(upiPayLink(shop.upi_id, shop.legal_name, total, invoice.invoice_no))
      : null,
  );
  const adjustment = $derived(tax ? total - tax.grandPaise : 0);
  async function saveDate() {
    if (!invoice || savingDate || billDate === invoice.date.slice(0, 10)) return;
    savingDate = true;
    dateError = "";
    try {
      await updateInvoiceDate(invoice.id, billDate);
      invoice = { ...invoice, date: billDate };
    } catch (cause) {
      dateError = typeof cause === "string" && cause.trim() ? cause : cause instanceof Error ? cause.message : "The bill date could not be saved.";
    } finally {
      savingDate = false;
    }
  }

  async function printInvoice() {
    printError = "";
    try {
      await invoke("print_preview");
    } catch (error) {
      printError = error instanceof Error ? error.message : "The print dialog could not be opened.";
    }
  }

  const initials = $derived(
    shop?.legal_name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase(),
  );
</script>

<div class="no-print page-head invoice-toolbar">
  <div>
    <a class="back" href="/bills">← Back to bills</a>
    <h1>Tax invoice {invoice?.invoice_no ?? ""}</h1>
  </div>
  <div class="print-controls">
    {#if invoice && shop && tax}
      <select class="tax-choice" aria-label="Invoice GST breakdown" bind:value={mode}>
        <option value="AUTO">Auto · {autoIntra ? "CGST + SGST" : "IGST"} ({rate}%)</option>
        <option value="IGST">Force IGST ({rate}%)</option>
        <option value="CGST_SGST">Force CGST + SGST ({rate / 2}% each)</option>
      </select>
      <label class="bill-date">Bill date
        <input type="date" bind:value={billDate} />
      </label>
      <button class="btn" type="button" disabled={savingDate || billDate === invoice.date.slice(0, 10)} onclick={saveDate}>{savingDate ? "Saving…" : "Save date"}</button>
      <button class="btn primary" type="button" onclick={printInvoice}>Print invoice</button>
    {/if}
  </div>
</div>
{#if dateError}<p class="err no-print" role="alert">{dateError}</p>{/if}
{#if printError}<p class="err no-print" role="alert">{printError}</p>{/if}

{#if loading}
  <p class="empty no-print" role="status">Opening invoice…</p>
{:else if loadError}
  <div class="empty no-print">
    <p class="err" role="alert">{loadError}</p>
    <button class="btn retry" type="button" onclick={() => attempt++}>Try again</button>
  </div>
{:else if invoice && shop && tax}
  <article class="invoice-sheet" aria-label={`Invoice ${invoice.invoice_no}`}>
    <header class="invoice-header">
      <div class="seller">
        {#if initials}<div class="seller-mark" aria-hidden="true">{initials}</div>{/if}
        <div class="seller-details">
          <h2>{shop.legal_name}</h2>
          {#if shop.tagline}<div>{shop.tagline}</div>{/if}
          {#if shop.address}<div class="address">{shop.address}</div>{/if}
          {#if shop.gstin || shop.msme}
            <div class="seller-facts">
              {#if shop.gstin}<span><strong>GSTIN:</strong> {shop.gstin}</span>{/if}
              {#if shop.msme}<span><strong>MSME/Udyam:</strong> {shop.msme}</span>{/if}
            </div>
          {/if}
          {#if shop.phone || shop.email || shop.website}
            <div class="seller-facts">
              {#if shop.phone}<span><strong>Phone:</strong> {shop.phone}</span>{/if}
              {#if shop.email}<span><strong>Email:</strong> {shop.email}</span>{/if}
              {#if shop.website}<span><strong>Web:</strong> {shop.website}</span>{/if}
            </div>
          {/if}
        </div>
      </div>
      <div class="document-title">
        <h2>Tax invoice</h2>
        <span>Original bill</span>
      </div>
    </header>

    <div class="invoice-meta">
      <section class="invoice-meta-card" aria-label="Customer details">
        <h3>Billed to</h3>
        <strong>{invoice.party_name || "—"}</strong>
        {#if invoice.address}<div class="address">{invoice.address}</div>{/if}
        <div>GSTIN: <span class="mono">{invoice.gst_no || "—"}</span></div>
      </section>
      <section class="invoice-meta-card" aria-label="Invoice details">
        <h3>Invoice details</h3>
        <dl class="invoice-facts">
          <dt>Invoice no.</dt><dd class="mono">{invoice.invoice_no}</dd>
          <dt>Date</dt><dd>{prettyDate(invoice.date)}</dd>
          <dt>Status</dt><dd>{invoice.payment_status}</dd>
        </dl>
      </section>
    </div>

    <table class="invoice-lines" aria-label="Invoice line items">
      <colgroup>
        <col class="serial" /><col class="hsn" /><col /><col class="quantity" /><col class="money" /><col class="money" />
      </colgroup>
      <thead>
        <tr>
          <th scope="col">No.</th><th scope="col">HSN/SAC</th><th scope="col">Particulars</th>
          <th scope="col" class="numeric">Qty</th><th scope="col" class="numeric">Rate</th><th scope="col" class="numeric">Taxable</th>
        </tr>
      </thead>
      <tbody>
        {#each lines as line, index (line.id)}
          <tr>
            <td>{index + 1}</td>
            <td class="mono">{line.hsn_sac || (line.category === "NEW_ITEM" ? "8448" : "998717")}</td>
            <td>
              {line.description}
              {#if line.gate_pass_no || line.challan_no}
                <div class="line-references">
                  {#if line.gate_pass_no}<span>GP {line.gate_pass_no}</span>{/if}
                  {#if line.challan_no}<span>Ch {line.challan_no}</span>{/if}
                </div>
              {/if}
            </td>
            <td class="numeric">{qty(line.qty_milli)}</td>
            <td class="numeric">{rupees(line.rate_paise)}</td>
            <td class="numeric">{rupees(line.taxable_paise)}</td>
          </tr>
        {:else}
          <tr><td colspan="6">No line items are recorded for this invoice.</td></tr>
        {/each}
      </tbody>
    </table>

    <section class="invoice-summary" aria-label="Invoice totals and payment details">
      <div class="payment">
        {#if shop.bank_name || shop.account_no || shop.ifsc || shop.upi_id}
          <h3>Payment details</h3>
          <div class="payment-row">
            <dl class="invoice-facts">
              {#if shop.bank_name}<dt>Bank</dt><dd>{shop.bank_name}</dd>{/if}
              {#if shop.account_no}<dt>Account no.</dt><dd class="mono">{shop.account_no}</dd>{/if}
              {#if shop.ifsc}<dt>IFSC</dt><dd class="mono">{shop.ifsc}</dd>{/if}
              {#if shop.upi_id}<dt>UPI ID</dt><dd class="mono">{shop.upi_id}</dd>{/if}
            </dl>
            {#if qr}
              <figure class="upi-qr">
                <svg viewBox="0 0 {qr.size} {qr.size}" role="img" aria-label="Scan to pay with UPI">
                  {#each qr.cells as cell (`${cell.x}-${cell.y}`)}
                    <rect x={cell.x} y={cell.y} width="1" height="1" />
                  {/each}
                </svg>
                <figcaption>Scan to Pay (UPI)</figcaption>
              </figure>
            {/if}
          </div>
        {/if}
      </div>
      <dl class="totals">
        <dt>Taxable value</dt><dd>{rupees(invoice.taxable_paise)}</dd>
        {#if intra}
          <dt>CGST @ {rate / 2}%</dt><dd>{rupees(tax.cgstPaise)}</dd>
          <dt>SGST @ {rate / 2}%</dt><dd>{rupees(tax.sgstPaise)}</dd>
        {:else}
          <dt>IGST @ {rate}%</dt><dd>{rupees(tax.igstPaise)}</dd>
        {/if}
        {#if adjustment}<dt>Adjustment</dt><dd>{rupees(adjustment)}</dd>{/if}
        <dt class="grand-total">Grand total</dt><dd class="grand-total">{rupees(total)}</dd>
      </dl>
      <p class="words"><strong>Amount in words:</strong> {inrWords(total)}</p>
    </section>

    <footer class="signature-block">
      <div>Prepared by</div>
      <div>Checked by</div>
      <div><strong>For {shop.legal_name}</strong><br />Authorised signatory</div>
    </footer>
  </article>
{:else}
  <p class="empty no-print">Invoice not found.</p>
{/if}

<style>
  .invoice-toolbar { flex-wrap: wrap; }
  .print-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .bill-date { display: inline-flex; align-items: center; gap: 6px; }
  .bill-date input {
    box-sizing: border-box; height: var(--control-height); padding: 0 8px;
    background: var(--field-bg); border: 1px solid var(--field-line); border-radius: var(--control-radius);
  }
  .print-controls :is(.btn, .tax-choice), .retry {
    box-sizing: border-box;
    height: var(--control-height);
    min-height: var(--control-height);
  }
  .tax-choice {
    max-width: min(280px, 100%); padding: 0 28px 0 10px; background-color: var(--surface); color: var(--ink);
    border: 1px solid var(--field-line); border-radius: var(--control-radius);
    appearance: none; -webkit-appearance: none;
    background-image: linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(135deg, var(--muted) 50%, transparent 50%);
    background-position: calc(100% - 16px) 14px, calc(100% - 11px) 14px;
    background-size: 5px 5px, 5px 5px; background-repeat: no-repeat;
  }
  .retry { margin-top: 8px; }

  .invoice-sheet {
    --paper-ink: #172635;
    --paper-muted: #455466;
    --paper-line: #b7c1cc;
    --paper-tint: #f0f3f6;
    width: min(210mm, 100%);
    margin: 0 auto;
    padding: clamp(12px, 3vw, 11mm);
    background: white;
    color: var(--paper-ink);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    overflow-wrap: anywhere;
    font-size: 12px;
    line-height: 1.4;
  }
  .invoice-header {
    display: flex; justify-content: space-between; align-items: start; gap: 14px;
    padding-bottom: 10px; border-bottom: 2px solid var(--paper-ink);
  }
  .seller { display: flex; align-items: start; gap: 10px; min-width: 0; }
  .seller-mark {
    flex: none; width: 36px; height: 36px; display: grid; place-items: center; font-weight: 700;
    border: 1px solid var(--paper-ink); border-radius: 6px;
  }
  .seller-details { min-width: 0; }
  .seller-details h2 { font-size: 18px; line-height: 1.15; margin-bottom: 3px; }
  .seller-facts, .line-references { display: flex; flex-wrap: wrap; gap: 2px 10px; color: var(--paper-muted); }
  .address { white-space: pre-line; }
  .document-title { flex: 0 0 auto; text-align: right; text-transform: uppercase; }
  .document-title h2 { font-size: 20px; letter-spacing: 0.035em; }
  .document-title span, .line-references { font-size: 10px; }
  .invoice-meta { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 8px; margin: 10px 0; }
  .invoice-meta-card { padding: 8px; border: 1px solid var(--paper-line); }
  h3 {
    font-size: 10px; font-weight: 600; letter-spacing: 0.07em; text-transform: uppercase;
    color: var(--paper-muted); margin: 0 0 4px;
  }
  .invoice-facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 2px 8px; margin: 0; }
  .invoice-facts dt { color: var(--paper-muted); }
  dd { margin: 0; }
  .invoice-lines { width: 100%; table-layout: fixed; border-collapse: collapse; }
  .serial { width: 6%; }
  .hsn { width: 13%; }
  .quantity { width: 10%; }
  .money { width: 17%; }
  th, td { padding: 5px 6px; border: 1px solid var(--paper-line); vertical-align: top; }
  th { background: var(--paper-tint); text-align: left; }
  .numeric { text-align: right; }
  .invoice-summary {
    display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 0.9fr);
    border: 1px solid var(--paper-line); border-top: 0;
  }
  .payment { padding: 8px; }
  .payment-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
  .upi-qr { flex: none; width: 72px; margin: 0; }
  .upi-qr svg { display: block; width: 72px; height: 72px; background: white; }
  .upi-qr rect { fill: #111; }
  .upi-qr figcaption { margin-top: 2px; font-size: 9px; font-weight: 600; text-align: center; line-height: 1.2; }
  .totals { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-content: start; margin: 0; }
  .totals :is(dt, dd) { padding: 3px 8px; border-left: 1px solid var(--paper-line); }
  .totals dd { text-align: right; }
  .totals .grand-total { font-weight: 700; border-top: 1px solid var(--paper-line); background: var(--paper-tint); }
  .words { grid-column: 1 / -1; margin: 0; padding: 6px 8px; border-top: 1px solid var(--paper-line); }
  .signature-block {
    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
    padding-top: 28px; gap: 16px; text-align: center;
  }
  .signature-block div { border-top: 1px solid var(--paper-ink); padding-top: 4px; }
  @media screen and (max-width: 610px) {
    .invoice-header { flex-direction: column-reverse; gap: 8px; }
    .document-title { text-align: left; }
  }
  @media screen and (max-width: 490px) {
    .invoice-meta, .invoice-summary { grid-template-columns: minmax(0, 1fr); }
    .totals :is(dt, dd) { border-left: 0; }
    .invoice-lines :is(th, td) { padding: 3px; }
  }
  @page { size: A4 portrait; margin: 12mm; }
  @media print {
    :global(html:has(.invoice-sheet)), :global(body:has(.invoice-sheet)),
    :global(.app:has(.invoice-sheet)), :global(.main:has(.invoice-sheet)), :global(.page:has(.invoice-sheet)) {
      display: block; height: auto; min-height: 0; overflow: visible;
    }
    .invoice-sheet {
      width: 100%; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; font-size: 9pt;
      color-scheme: light; print-color-adjust: exact; -webkit-print-color-adjust: exact;
    }
    .invoice-header, .invoice-meta, tr, .invoice-summary, .signature-block {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    thead { display: table-header-group; }
    .invoice-header, .invoice-meta { break-after: avoid; }
  }
</style>
