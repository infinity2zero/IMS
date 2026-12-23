<script lang="ts">
  import { goto } from "$app/navigation";
  import DataTable from "$lib/components/DataTable.svelte";
  import { prettyDate } from "$lib/money";
  import { loadLedger, type LedgerRow } from "$lib/queries";

  let rows = $state<LedgerRow[]>([]);
  let error = $state("");

  $effect(() => {
    let active = true;
    loadLedger().then((data) => { if (active) rows = data; }).catch(() => {
      if (active) error = "The ledger could not be loaded.";
    });
    return () => { active = false; };
  });

  const columns = [
    { key: "challan_no", header: "Inward", mono: true, sort: "number" as const, href: (row: { id?: number; [key: string]: unknown }) => `/challans/${row.id}` },
    { key: "party_name", header: "Party", clip: true },
    { key: "when", header: "Date", sortKey: "date" },
    { key: "returns", header: "Returns", clip: true },
    { key: "gate_pass_no", header: "Gate pass", mono: true },
    {
      key: "bill",
      header: "Invoice",
      mono: true,
      href: (row: { invoice_id?: number | null; [key: string]: unknown }) => row.invoice_id ? `/bills/${row.invoice_id}` : undefined,
    },
  ];
  const view = $derived(rows.map((row) => ({
    ...row,
    when: prettyDate(row.date),
    returns: row.returns_text || "Returned",
    bill: row.invoice_no || "Pending",
  })));
</script>

<div class="page-head">
  <div>
    <h1>Ledger</h1>
    <p class="lead">Returned inward challans, with the outward challans and the bill number.</p>
  </div>
</div>

{#if error}<p class="err" role="alert">{error}</p>{/if}
<DataTable
  {columns}
  rows={view}
  onselect={(row) => goto(`/challans/${(row as unknown as LedgerRow).id}`)}
/>
