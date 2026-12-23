<script lang="ts">
  import { page } from "$app/state";
  import { replaceState } from "$app/navigation";
  import DataTable from "$lib/components/DataTable.svelte";
  import { desk } from "$lib/desk.svelte";
  import { rupees } from "$lib/money";
  import { loadItems, loadStats, saveItem } from "$lib/queries";
  import type { CatalogItem } from "$lib/types";

  let rows = $state<CatalogItem[]>([]);
  let selected = $state<CatalogItem | null>(null);
  let modal = $state(false);
  let name = $state("");
  let hsn = $state("998717");
  let category = $state("REPAIR");
  let rate = $state("0");
  let grade = $state("");
  let editing = $state<number | null>(null);

  async function reload() {
    rows = await loadItems("");
  }
  $effect(() => {
    const record = Number(page.url.searchParams.get("record"));
    let active = true;
    loadItems("").then((data) => {
      if (!active) return;
      rows = data;
      const match = rows.find((row) => row.id === record);
      if (match) fill(match);
    });
    return () => { active = false; };
  });

  function fill(item: CatalogItem | null) {
    editing = item?.id ?? null;
    name = item?.name ?? "";
    hsn = item?.hsn_sac ?? "998717";
    category = item?.category ?? "REPAIR";
    rate = item ? String(item.default_rate_paise / 100) : "0";
    grade = item?.grade ?? "";
    modal = true;
  }
  function close() {
    modal = false;
    if (page.url.searchParams.has("record")) replaceState("/items", {});
  }
  async function save(event: Event) {
    event.preventDefault();
    if (!name.trim()) return;
    const id = await saveItem({
      id: editing ?? undefined,
      name: name.trim(),
      hsn_sac: hsn.trim() || (category === "NEW_ITEM" ? "8448" : "998717"),
      category,
      default_rate_paise: Math.round(Number(rate || 0) * 100),
      grade,
    });
    close();
    await reload();
    desk.items = (await loadStats()).items;
    selected = rows.find((row) => row.id === id) ?? selected;
  }

  const columns = [
    { key: "name", header: "Item", clip: true },
    { key: "category", header: "Type", chip: true },
    { key: "hsn_sac", header: "HSN", mono: true },
    { key: "rate", header: "Rate", align: "right" as const, mono: true, sortKey: "default_rate_paise", sort: "number" as const },
    { key: "usage_count", header: "Used", align: "right" as const, sort: "number" as const },
  ];
  const view = $derived(rows.map((row) => ({ ...row, rate: rupees(row.default_rate_paise) })));
</script>

<div class="page-head">
  <div>
    <h1>Item catalog</h1>
    <p class="lead">Click a row to edit it. A bill can still type its own rate.</p>
  </div>
  <button class="btn primary" type="button" onclick={() => fill(null)}>Add item</button>
</div>

<DataTable {columns} rows={view} onselect={(row) => fill(row as unknown as CatalogItem)} />

{#if modal}
  <div class="modal-back" role="presentation" onclick={close}>
    <div class="modal" role="dialog" aria-label="Catalog item details" tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={(event) => { if (event.key === "Escape") close(); }}>
    <form class="form" onsubmit={save}>
      <h2>{editing ? "Edit item" : "Add item"}</h2>
      <label class="field">Description<input bind:value={name} required /></label>
      <label class="field">Type
        <select bind:value={category}>
          <option value="REPAIR">Repair</option>
          <option value="NEW_ITEM">New item</option>
        </select>
      </label>
      <label class="field">HSN / SAC<input bind:value={hsn} /></label>
      <label class="field">Default rate (₹)<input bind:value={rate} inputmode="decimal" /></label>
      <label class="field">Grade<input bind:value={grade} /></label>
      <div class="form-actions"><button class="btn" type="button" onclick={close}>Cancel</button><button class="btn primary" type="submit">Save</button></div>
    </form>
    </div>
  </div>
{/if}
