<script lang="ts">
  import { invoke } from "@tauri-apps/api/core";
  import { page } from "$app/state";
  import { prettyDate, qty, rupees } from "$lib/money";
  import { loadChallan, loadChallanInvoice, loadLines, loadShop } from "$lib/queries";
  import type { Challan, ChallanLine, ShopProfile } from "$lib/types";

  let challan = $state<Challan | null>(null);
  let lines = $state<ChallanLine[]>([]);
  let shop = $state<ShopProfile | null>(null);
  let bill = $state<{ id: number; invoice_no: string } | null>(null);
  let copies = $state("both");
  let showRates = $state(true);
  let loading = $state(true);
  let loadError = $state("");
  let printError = $state("");
  let attempt = $state(0);

  const id = $derived(Number(page.params.id));
  const copyMarks = $derived(copies === "original" ? ["Original copy"] : copies === "duplicate" ? ["Duplicate copy"] : ["Original copy", "Duplicate copy"]);
  const initials = $derived(shop?.legal_name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase());
  const totalQty = $derived(lines.reduce((sum, line) => sum + line.qty_milli, 0));
  const totalValue = $derived(lines.reduce((sum, line) => sum + amount(line), 0));

  function amount(line: ChallanLine) {
    return Math.trunc((line.qty_milli * line.rate_paise + 500) / 1000);
  }

  $effect(() => load(id, attempt));

  function load(challanId: number, _attempt: number) {
    let active = true;
    const valid = Number.isSafeInteger(challanId) && challanId > 0;
    challan = null;
    lines = [];
    shop = null;
    bill = null;
    loadError = "";
    loading = valid;
    if (valid) {
      void Promise.all([loadChallan(challanId), loadLines(challanId), loadShop(), loadChallanInvoice(challanId)])
        .then(([row, items, seller, invoice]) => {
          if (!active) return;
          challan = row;
          lines = items;
          shop = seller;
          bill = invoice;
        })
        .catch((cause) => {
          if (active) loadError = cause instanceof Error ? cause.message : "The challan could not be opened.";
        })
        .finally(() => {
          if (active) loading = false;
        });
    }
    return () => { active = false; };
  }

  async function printChallan() {
    printError = "";
    try {
      await invoke("print_preview");
    } catch (error) {
      printError = error instanceof Error ? error.message : "The print dialog could not be opened.";
    }
  }
</script>

<div class="no-print page-head">
  <div>
    <a class="back" href="/challans">← Back to challans</a>
    <h1>Challan {challan?.challan_no ?? ""}</h1>
  </div>
  {#if challan && shop}
    <div class="print-controls">
      <select aria-label="Challan copies" bind:value={copies}>
        <option value="both">Original and duplicate</option>
        <option value="original">Original copy</option>
        <option value="duplicate">Duplicate copy</option>
      </select>
      <label class="rates"><input type="checkbox" bind:checked={showRates} /> Show rates</label>
      <button class="btn primary" type="button" onclick={printChallan}>Print challan</button>
    </div>
  {/if}
</div>
{#if printError}<p class="err no-print" role="alert">{printError}</p>{/if}

{#if loading}
  <p class="empty no-print">Opening challan…</p>
{:else if loadError}
  <p class="err no-print" role="alert">{loadError}</p>
{:else if challan && shop}
  {#each copyMarks as copy, index (copy)}
    <article class="invoice-sheet" class:next-copy={index > 0} aria-label={`Challan ${challan.challan_no} ${copy}`}>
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
          <h2>{challan.direction === "INWARD" ? "Inward challan" : "Dispatch challan"}</h2>
          <span>{challan.doc_type}</span>
          <span>{copy}</span>
        </div>
      </header>

      <div class="invoice-meta">
        <section class="invoice-meta-card" aria-label="Consignee details">
          <h3>Consignee</h3>
          <strong>{challan.party_name}{challan.branch_division ? ` (${challan.branch_division})` : ""}</strong>
          {#if challan.address}<div class="address">{challan.address}</div>{/if}
          <div>GSTIN: <span class="mono">{challan.gst_no || "—"}</span></div>
          {#if challan.pan_no}<div>PAN: <span class="mono">{challan.pan_no}</span></div>{/if}
        </section>
        <section class="invoice-meta-card" aria-label="Challan details">
          <h3>Challan details</h3>
          <dl class="invoice-facts">
            <dt>Challan no.</dt><dd class="mono">{challan.challan_no}</dd>
            <dt>Date</dt><dd>{prettyDate(challan.date)}</dd>
            <dt>Gate pass</dt><dd class="mono">{challan.gate_pass_no || "—"}</dd>
            <dt>PO no.</dt><dd class="mono">{challan.po_no || "—"}</dd>
            <dt>WO no.</dt><dd>{challan.wo_no || "—"}</dd>
            <dt>Department</dt><dd>{challan.department || "—"}</dd>
            <dt>Bill</dt><dd>{bill ? bill.invoice_no : "Unbilled"}</dd>
          </dl>
        </section>
      </div>

      <table class="invoice-lines" aria-label="Challan items">
        <thead>
          <tr>
            <th>No.</th><th>Item</th><th>Gate pass</th><th class="numeric">Qty</th>
            {#if showRates}<th class="numeric">Rate</th><th class="numeric">Amount</th>{/if}
          </tr>
        </thead>
        <tbody>
          {#each lines as line, lineIndex (line.id)}
            <tr>
              <td>{lineIndex + 1}</td>
              <td>
                {line.description}
                {#if line.ident_no || line.grade}
                  <div class="line-references">
                    {#if line.ident_no}<span>Ident {line.ident_no}</span>{/if}
                    {#if line.grade}<span>Grade {line.grade}</span>{/if}
                  </div>
                {/if}
              </td>
              <td class="mono">{line.ref_gate_pass_no || challan.gate_pass_no || "—"}</td>
              <td class="numeric">{qty(line.qty_milli)}</td>
              {#if showRates}
                <td class="numeric">{rupees(line.rate_paise)}</td>
                <td class="numeric">{rupees(amount(line))}</td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
      <section class="invoice-summary">
        <p class="terms">Goods received on a returnable basis are to be returned within 30 days. Report any damage during fabrication within 2 working days.</p>
        <dl class="totals">
          <dt>Total quantity</dt><dd>{qty(totalQty)}</dd>
          {#if showRates}<dt class="grand-total">Total</dt><dd class="grand-total">{rupees(totalValue)}</dd>{/if}
        </dl>
      </section>
      <footer class="signature-block">
        <div>Prepared by</div>
        <div>Receiver’s seal and sign</div>
        <div><strong>For {shop.legal_name}</strong><br />Authorised signatory</div>
      </footer>
    </article>
  {/each}
{:else}
  <p class="empty no-print">Challan not found.</p>
{/if}

<style>
  .print-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .print-controls select, .rates {
    height: var(--control-height); background: var(--field-bg); border: 1px solid var(--field-line);
    border-radius: var(--control-radius); padding: 0 10px;
  }
  .rates { display: inline-flex; align-items: center; gap: 6px; }
  .invoice-sheet {
    --paper-ink: #172635; --paper-muted: #455466; --paper-line: #b7c1cc; --paper-tint: #f0f3f6;
    width: min(210mm, 100%); margin: 16px auto 0; padding: clamp(12px, 3vw, 11mm);
    background: white; color: var(--paper-ink); border: 1px solid var(--line); border-radius: var(--radius);
    box-shadow: var(--shadow); font-size: 12px; line-height: 1.4;
  }
  .invoice-sheet:first-of-type { margin-top: 0; }
  .invoice-header { display: flex; justify-content: space-between; gap: 14px; padding-bottom: 10px; border-bottom: 2px solid var(--paper-ink); }
  .seller { display: flex; gap: 10px; min-width: 0; }
  .seller-mark { flex: none; width: 36px; height: 36px; display: grid; place-items: center; font-weight: 700; border: 1px solid var(--paper-ink); border-radius: 6px; }
  .seller-details h2 { font-size: 18px; margin-bottom: 3px; }
  .seller-facts, .line-references { display: flex; flex-wrap: wrap; gap: 2px 10px; color: var(--paper-muted); }
  .address { white-space: pre-line; }
  .document-title { text-align: right; text-transform: uppercase; }
  .document-title h2 { font-size: 20px; }
  .document-title span { display: block; font-size: 10px; }
  .invoice-meta { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 8px; margin: 10px 0; }
  .invoice-meta-card { padding: 8px; border: 1px solid var(--paper-line); }
  h3 { font-size: 10px; letter-spacing: 0.07em; text-transform: uppercase; color: var(--paper-muted); margin: 0 0 4px; }
  .invoice-facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 2px 8px; margin: 0; }
  .invoice-facts dt { color: var(--paper-muted); }
  dd { margin: 0; }
  .invoice-lines { width: 100%; border-collapse: collapse; }
  th, td { padding: 5px 6px; border: 1px solid var(--paper-line); vertical-align: top; }
  th { background: var(--paper-tint); text-align: left; }
  .numeric { text-align: right; }
  .invoice-summary { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(180px, 0.6fr); border: 1px solid var(--paper-line); border-top: 0; }
  .terms { margin: 0; padding: 8px; color: var(--paper-muted); }
  .totals { display: grid; grid-template-columns: 1fr auto; margin: 0; }
  .totals :is(dt, dd) { padding: 3px 8px; }
  .totals .grand-total { font-weight: 700; background: var(--paper-tint); }
  .signature-block { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; padding-top: 28px; text-align: center; }
  .signature-block div { border-top: 1px solid var(--paper-ink); padding-top: 4px; }
  @page { size: A4 portrait; margin: 12mm; }
  @media print {
    .invoice-sheet { width: 100%; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; font-size: 9pt; }
    .next-copy { break-before: page; }
    .invoice-header, .invoice-meta, tr, .invoice-summary, .signature-block { break-inside: avoid; }
  }
</style>
