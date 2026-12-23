<script lang="ts">
  import { goto } from "$app/navigation";
  import DataTable from "$lib/components/DataTable.svelte";
  import { prettyDate, qty, rupees } from "$lib/money";
  import { loadStats, loadWaitingChallans } from "$lib/queries";
  import type { DashboardStats, WaitingChallan } from "$lib/types";
  import { onMount } from "svelte";

  let stats = $state<DashboardStats | null>(null);
  let waiting = $state<WaitingChallan[]>([]);
  let loadError = $state("");

  onMount(async () => {
    try {
      const [nextStats, nextWaiting] = await Promise.all([
        loadStats(),
        loadWaitingChallans(),
      ]);
      stats = nextStats;
      waiting = nextWaiting;
    } catch {
      loadError = "The desk totals could not be loaded.";
    }
  });

  function daysWaiting(date: string) {
    const start = Date.parse(`${date.slice(0, 10)}T00:00:00`);
    if (!Number.isFinite(start)) return 0;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.max(0, Math.round((today.getTime() - start) / 86_400_000));
  }

  function age(date: string) {
    const days = daysWaiting(date);
    if (!date) return prettyDate(date);
    if (days === 0) return "Today";
    return days === 1 ? "1 day" : `${days} days`;
  }

  const columns = [
    { key: "challan_no", header: "No.", mono: true, sort: "number" as const },
    { key: "party_name", header: "Party", clip: true },
    { key: "status", header: "Status", chip: true },
    { key: "when", header: "Waiting", sortKey: "days", sort: "number" as const },
    { key: "left", header: "Left", align: "right" as const, sortKey: "bal_qty_milli", sort: "number" as const },
  ];
  const view = $derived(
    waiting.map((job) => ({
      ...job,
      days: daysWaiting(job.date),
      when: age(job.date),
      left: `${qty(job.bal_qty_milli)} left`,
    })),
  );
</script>

<div class="page-head">
  <div>
    <h1>Shop desk</h1>
    <p class="lead">Work still in the shop, oldest inward challans first.</p>
  </div>
  <a class="btn primary" href="/challan">Create challan</a>
</div>

{#if loadError}
  <p class="err" role="alert">{loadError}</p>
{:else if stats}
  <div class="cards">
    <a class="card" href="/challans?dir=INWARD&status=OPEN">
      <div class="k">Open challans</div>
      <div class="v">{stats.open_jobs}</div>
      <div class="s">Inward not fully returned</div>
    </a>
    <a class="card" href="/challans?dir=INWARD&status=BILL">
      <div class="k">Ready to bill</div>
      <div class="v">{stats.ready_to_bill}</div>
      <div class="s">Returned, not invoiced</div>
    </a>
    <a class="card" href="/bills?pay=PENDING">
      <div class="k">Unpaid bills</div>
      <div class="v">{rupees(stats.pending_paise, true)}</div>
      <div class="s">{stats.unpaid_count} invoices</div>
    </a>
    <a class="card" href="/bills">
      <div class="k">Billed</div>
      <div class="v">{rupees(stats.billed_paise, true)}</div>
      <div class="s">{stats.invoices} tax invoices</div>
    </a>
    <a class="card" href="/items">
      <div class="k">Item catalog</div>
      <div class="v">{stats.items}</div>
      <div class="s">{stats.parties} parties on file</div>
    </a>
  </div>
{/if}

<section class="desk-table">
  <div class="panel-head">
    <h2>Waiting longest</h2>
    <a href="/challans?dir=INWARD">All inward</a>
  </div>
  <DataTable
    rows={view}
    {columns}
    editHref={(row) => `/challan?edit=${row.id}`}
    onselect={(row) => goto(`/challan?edit=${row.id}`)}
  />
</section>

<style>
  .panel-head a { color: var(--muted); font-size: 12px; }
  .panel-head a:hover { color: var(--brand); }
  .desk-table { margin-top: 12px; }
  .desk-table .panel-head { padding: 0 2px 8px; }
  .desk-table :global(.panel) { margin: 0; }
</style>
