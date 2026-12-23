<script lang="ts">
  import { page } from "$app/state";
  import { downloadWorkbook, stamp } from "$lib/csv";
  import DataTable from "$lib/components/DataTable.svelte";
  import { desk } from "$lib/desk.svelte";
  import { prettyDate, qty } from "$lib/money";
  import { deleteChallan, loadChallanRegister, loadChallans, loadLines, loadStats } from "$lib/queries";
  import type { Challan, ChallanLine, ChallanStatusFilter } from "$lib/types";

  let rows = $state<Challan[]>([]);
  let selected = $state<Challan | null>(null);
  let lines = $state<ChallanLine[]>([]);
  let modal = $state(false);
  let removing = $state<Challan | null>(null);
  let deleting = $state(false);
  let deleteError = $state("");
  let error = $state("");
  let saved = $state("");

  const dir = $derived(page.url.searchParams.get("dir") || "");
  const status = $derived((page.url.searchParams.get("status") || "") as ChallanStatusFilter);

  function href(nextDir: string, nextStatus: string) {
    const params = new URLSearchParams();
    if (nextDir) params.set("dir", nextDir);
    if (nextStatus) params.set("status", nextStatus);
    const query = params.toString();
    return query ? `/challans?${query}` : "/challans";
  }

  async function reload() {
    rows = await loadChallans(dir, status, "");
    const stats = await loadStats();
    desk.openJobs = stats.open_jobs;
    desk.challans = stats.challans;
    desk.pendingPaise = stats.pending_paise;
  }

  $effect(() => {
    let active = true;
    loadChallans(dir, status, "").then((data) => {
      if (active) { rows = data; error = ""; }
    }).catch(() => { if (active) error = "Could not load challans."; });
    return () => { active = false; };
  });

  function askDelete(row: Record<string, unknown>) {
    removing = row as unknown as Challan;
    deleteError = "";
  }

  async function confirmDelete() {
    if (!removing) return;
    deleting = true;
    const id = removing.id;
    try {
      await deleteChallan(id);
      if (selected?.id === id) modal = false;
      removing = null;
      await reload();
    } catch (reason) {
      deleteError = typeof reason === "string" ? reason : reason instanceof Error ? reason.message : "Could not delete that challan.";
    } finally {
      deleting = false;
    }
  }

  const statusLabel: Record<string, string> = { OPEN: "Open", PARTIAL: "Partial", RETURNED: "Returned" };

  async function exportRegister() {
    error = "";
    saved = "";
    try {
      const lines = await loadChallanRegister(dir, status);
      if (!lines.length) {
        error = "Nothing to export.";
        return;
      }
      const path = await downloadWorkbook(`Challan_Register_${stamp()}.xlsx`, "Challans", [
        "Direction", "Challan no.", "Date", "Gate pass", "PO no.", "WO no.", "Party", "Type", "Status",
        "Item", "Ident", "Grade", "Qty", "Left", "Rate", "Amount",
      ], lines.map((line) => [
        line.direction === "INWARD" ? "Inward" : "Outward",
        line.challan_no,
        line.date,
        line.gate_pass_no,
        line.po_no,
        line.wo_no,
        line.party_name,
        line.doc_type,
        statusLabel[line.status] ?? line.status,
        line.description,
        line.ident_no,
        line.grade,
        line.qty_milli / 1000,
        line.bal_qty_milli / 1000,
        line.rate_paise / 100,
        Math.trunc((line.qty_milli * line.rate_paise + 500) / 1000) / 100,
      ]));
      saved = path ? `Saved to ${path}` : "";
    } catch (cause) {
      error = typeof cause === "string" && cause.trim() ? cause : cause instanceof Error ? cause.message : "The register could not be exported.";
    }
  }

  async function open(row: Record<string, unknown>) {
    selected = row as unknown as Challan;
    const id = selected.id;
    try {
      const loaded = await loadLines(id);
      if (selected?.id === id) { lines = loaded; modal = true; }
    } catch { error = "Could not load challan items."; }
  }

  const columns = [
    { key: "challan_no", header: "No.", mono: true, sort: "number" as const, pin: "left" as const },
    { key: "direction", header: "Direction", chip: true },
    { key: "party_name", header: "Party", clip: true },
    { key: "gate_pass_no", header: "Gate pass", mono: true },
    { key: "when", header: "Date", sortKey: "date" },
    { key: "doc_type", header: "Type", clip: true },
    { key: "status", header: "Status", chip: true },
    { key: "left", header: "Left", align: "right" as const, sortKey: "bal_qty_milli", sort: "number" as const },
    { key: "items", header: "Items", clip: true },
  ];

  const view = $derived(
    rows.map((row) => ({
      ...row,
      when: prettyDate(row.date),
      left: `${qty(row.bal_qty_milli || 0)} / ${qty(row.qty_milli || 0)}`,
    })),
  );
</script>

<div class="page-head">
  <div>
    <h1>Challans</h1>
    <p class="lead">Track inward work, outward movements, and what is ready to bill.</p>
  </div>
  <button class="btn" type="button" onclick={exportRegister}>Export Excel</button>
</div>

<div class="filters">
  <div class="tabs">
    <a class="tab" class:on={dir === ""} href={href("", status)}>All</a>
    <a class="tab" class:on={dir === "INWARD"} href={href("INWARD", status)}>Inward</a>
    <a class="tab" class:on={dir === "OUTWARD"} href={href("OUTWARD", status)}>Outward</a>
  </div>
  <div class="tabs">
    <a class="tab" class:on={status === ""} href={href(dir, "")}>All statuses</a>
    <a class="tab" class:on={status === "OPEN"} href={href(dir, "OPEN")}>Open</a>
    <a class="tab" class:on={status === "PARTIAL"} href={href(dir, "PARTIAL")}>Partial</a>
    <a class="tab" class:on={status === "RETURNED"} href={href(dir, "RETURNED")}>Returned</a>
    <a class="tab" class:on={status === "BILL"} href={href(dir, "BILL")}>Ready to bill</a>
  </div>
</div>

{#if error}<p class="err" role="alert">{error}</p>{/if}
{#if saved}<p class="hint" role="status">{saved}</p>{/if}
<DataTable
  {columns}
  rows={view}
  onselect={open}
  pinEdit
  editHref={(row) => `/challan?edit=${row.id}`}
  ondelete={askDelete}
  deleteLabel={(row) => `Delete challan ${row.challan_no}`}
/>

{#if modal && selected}
  <div class="modal-back" role="presentation" onclick={() => (modal = false)}>
    <div class="modal" role="dialog" tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={() => {}}>
      <h2 class="mono">Challan {selected.challan_no}</h2>
      <p>
        {selected.party_name} · {prettyDate(selected.date)} · {selected.doc_type}
        <span class="chip {selected.direction === "INWARD" ? "inward" : "outward"}">{selected.direction === "INWARD" ? "Inward" : "Outward"}</span>
        <span class="chip {selected.status === "OPEN" ? "open" : selected.status === "PARTIAL" ? "partial" : "returned"}">
          {selected.status === "OPEN" ? "Open" : selected.status === "PARTIAL" ? "Partial" : "Returned"}
        </span>
      </p>
      <table class="data">
        <thead><tr><th>Item</th><th class="right">Qty</th><th class="right">Left</th><th>HSN</th></tr></thead>
        <tbody>
          {#each lines as line (line.id)}
            <tr><td>{line.description}</td><td class="right">{qty(line.qty_milli)}</td><td class="right">{qty(line.bal_qty_milli)}</td><td class="mono">{line.hsn_sac}</td></tr>
          {/each}
        </tbody>
      </table>
      <div class="form-actions">
        <button class="btn" type="button" onclick={() => (modal = false)}>Close</button>
        <a class="btn" href={`/challans/${selected.id}`}>Print challan</a>
        <a class="btn" href={`/challan?edit=${selected.id}`}>Edit challan</a>
        {#if selected.direction === "INWARD" && selected.status === "RETURNED" && !selected.billed}
          <a class="btn primary" href={`/bills/new?challan=${selected.id}`}>Create bill</a>
        {/if}
      </div>
    </div>
  </div>
{/if}

{#if removing}
  <div class="modal-back" role="presentation" onclick={() => { if (!deleting) removing = null; }}>
    <div class="modal" role="dialog" aria-label="Delete challan" tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={() => {}}>
      <h2 class="mono">Delete challan {removing.challan_no}</h2>
      <p>
        {#if removing.direction === "OUTWARD"}
          This removes the outward challan and puts its quantity back on the inward challan.
        {:else}
          This removes the inward challan and its items. Outward returns have to be deleted first.
        {/if}
        A challan on a bill stays in the books.
      </p>
      {#if deleteError}<p class="err" role="alert">{deleteError}</p>{/if}
      <div class="form-actions">
        <button class="btn" type="button" disabled={deleting} onclick={() => (removing = null)}>Cancel</button>
        <button class="btn danger" type="button" disabled={deleting} onclick={confirmDelete}>Delete challan</button>
      </div>
    </div>
  </div>
{/if}
