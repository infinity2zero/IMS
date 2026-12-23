<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { getLocalTimeZone, parseDate, today, type DateValue } from "@internationalized/date";
  import DateField from "$lib/components/DateField.svelte";
  import { desk } from "$lib/desk.svelte";
  import { prettyDate, qty, rupees } from "$lib/money";
  import {
    createInvoice, loadBillableChallans, loadBillableLines, loadChallan, loadShop, loadStats, nextInvoiceNo,
    type BillableChallan, type BillableLine,
  } from "$lib/queries";
  import { isIntraState, splitTax } from "$lib/tax";
  import type { ShopProfile } from "$lib/types";

  let shop = $state<ShopProfile | null>(null);
  let challans = $state<BillableChallan[]>([]);
  let lines = $state<BillableLine[]>([]);
  let chosen = $state<number[]>([]);
  let rates = $state<Record<number, string>>({});
  let date = $state<DateValue | undefined>(today(getLocalTimeZone()));
  let invoiceNo = $state(49);
  let loading = $state(true);
  let saving = $state(false);
  let error = $state("");

  const sourceId = $derived(Number(page.url.searchParams.get("challan")));
  const party = $derived(challans[0] ?? null);
  const selectedLines = $derived(lines.filter((line) => chosen.includes(line.challan_id)));
  const rateBp = $derived(shop?.default_gst_rate_bp ?? 1800);
  const intra = $derived(party ? isIntraState(party.gst_no, party.address, "AUTO", shop?.gst_state || "24") : true);
  const taxable = $derived(selectedLines.reduce((sum, line) => sum + lineAmount(line), 0));
  const tax = $derived(splitTax(taxable, intra, rateBp / 100));

  function lineAmount(line: BillableLine) {
    const rate = readPaise(rates[line.id] ?? "");
    if (rate === null) return 0;
    return Math.trunc((line.qty_milli * rate + 500) / 1000);
  }

  function readPaise(text: string) {
    const match = /^(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(text.trim());
    if (!match) return null;
    const decimals = match[2] ?? match[3] ?? "";
    if (decimals.length > 2) return null;
    const result = Number((match[1] ?? "0") + decimals.padEnd(2, "0"));
    return Number.isSafeInteger(result) && result <= 1_000_000_000_000 ? result : null;
  }

  function errorText(cause: unknown, fallback: string) {
    return cause instanceof Error ? cause.message : typeof cause === "string" && cause.trim() ? cause : fallback;
  }

  $effect(() => {
    const id = sourceId;
    let active = true;
    loading = true;
    error = "";
    void (async () => {
      try {
        if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Open Create bill from a returned challan.");
        const [source, seller, number] = await Promise.all([loadChallan(id), loadShop(), nextInvoiceNo()]);
        if (!active) return;
        if (!source || source.direction !== "INWARD" || source.status !== "RETURNED") {
          throw new Error("Only a fully returned inward challan can be billed.");
        }
        const ready = await loadBillableChallans(source.party_id);
        if (!active) return;
        if (!ready.some((row) => row.id === id)) throw new Error("This challan is already on a bill.");
        const items = await loadBillableLines(ready.map((row) => row.id));
        if (!active) return;
        shop = seller;
        challans = ready;
        lines = items;
        chosen = [id];
        invoiceNo = number;
        date = parseDate(today(getLocalTimeZone()).toString());
        rates = Object.fromEntries(items.map((line) => [line.id, (line.rate_paise / 100).toFixed(2)]));
      } catch (cause) {
        if (active) error = errorText(cause, "The bill could not be opened.");
      } finally {
        if (active) loading = false;
      }
    })();
    return () => { active = false; };
  });

  function toggle(id: number) {
    chosen = chosen.includes(id) ? chosen.filter((value) => value !== id) : [...chosen, id];
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (saving || !party) return;
    error = "";
    const iso = date?.toString();
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
      error = "Enter a valid bill date.";
      return;
    }
    if (!chosen.length) {
      error = "Choose at least one challan.";
      return;
    }
    const payload = [];
    for (const line of selectedLines) {
      const ratePaise = readPaise(rates[line.id] ?? "");
      if (ratePaise === null) {
        error = `Enter a rate for ${line.description}.`;
        return;
      }
      payload.push({ challanLineId: line.id, ratePaise });
    }
    saving = true;
    try {
      const id = await createInvoice({ partyId: party.party_id, date: iso, challanIds: chosen, rates: payload });
      const stats = await loadStats();
      desk.invoices = stats.invoices;
      desk.pendingPaise = stats.pending_paise;
      await goto(`/bills/${id}`);
    } catch (cause) {
      error = errorText(cause, "The bill could not be saved.");
      saving = false;
    }
  }
</script>

<div class="page-head">
  <div>
    <a class="back" href="/challans?dir=INWARD&status=BILL">← Ready to bill</a>
    <h1>Create bill</h1>
    <p class="lead">{party ? `${party.party_name} · bill ${invoiceNo}` : "A tax invoice for returned challans."}</p>
  </div>
</div>

{#if loading}
  <p class="empty">Opening the challan…</p>
{:else if !party}
  <p class="err" role="alert">{error}</p>
{:else}
  <form class="form bill-form" onsubmit={save}>
    <DateField label="Bill date" bind:value={date} disabled={saving} required />
    <fieldset class="picker" disabled={saving}>
      <legend>Challans on this bill</legend>
      {#each challans as challan (challan.id)}
        <label>
          <input type="checkbox" checked={chosen.includes(challan.id)} aria-label={`Include challan ${challan.challan_no}`} onchange={() => toggle(challan.id)} />
          <span class="mono">{challan.challan_no}</span>
          <span>{prettyDate(challan.date)}{challan.gate_pass_no ? ` · ${challan.gate_pass_no}` : ""}</span>
        </label>
      {/each}
    </fieldset>

    <div class="panel">
      <table class="data">
        <thead>
          <tr><th>Challan</th><th>Item</th><th class="right">Qty</th><th class="right">Rate</th><th class="right">Amount</th></tr>
        </thead>
        <tbody>
          {#each selectedLines as line (line.id)}
            <tr>
              <td class="mono">{line.challan_no}</td>
              <td>{line.description}</td>
              <td class="right">{qty(line.qty_milli)}</td>
              <td class="num"><input aria-label={`Rate for ${line.description} on challan ${line.challan_no}`} bind:value={rates[line.id]} inputmode="decimal" disabled={saving} /></td>
              <td class="right mono">{rupees(lineAmount(line))}</td>
            </tr>
          {:else}
            <tr><td colspan="5">Choose a challan to list its items.</td></tr>
          {/each}
        </tbody>
      </table>
    </div>

    <dl class="kv">
      <dt>Taxable value</dt><dd class="mono">{rupees(taxable)}</dd>
      {#if intra}
        <dt>CGST {(rateBp / 200).toLocaleString("en-IN")}%</dt><dd class="mono">{rupees(tax.cgstPaise)}</dd>
        <dt>SGST {(rateBp / 200).toLocaleString("en-IN")}%</dt><dd class="mono">{rupees(tax.sgstPaise)}</dd>
      {:else}
        <dt>IGST {rateBp / 100}%</dt><dd class="mono">{rupees(tax.igstPaise)}</dd>
      {/if}
      <dt>Grand total</dt><dd class="mono">{rupees(tax.grandPaise)}</dd>
    </dl>
    <p class="hint">The challan quantity and status stay as they are. The bill is saved as pending.</p>
    {#if error}<p class="err" role="alert">{error}</p>{/if}
    <div class="form-actions">
      <a class="btn" href="/challans?dir=INWARD&status=BILL">Cancel</a>
      <button class="btn primary" type="submit" disabled={saving || !chosen.length}>{saving ? "Saving…" : "Save bill"}</button>
    </div>
  </form>
{/if}

<style>
  .bill-form { max-width: 860px; }
  .picker { display: grid; gap: 6px; margin: 0; padding: 0; border: 0; }
  .picker legend { color: var(--muted); font-size: 12px; font-weight: 500; }
  .picker label { display: flex; align-items: center; gap: 8px; min-height: var(--control-height); }
  .picker input { width: 16px; height: 16px; }
</style>
