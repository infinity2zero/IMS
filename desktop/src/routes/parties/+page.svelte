<script lang="ts">
  import { page } from "$app/state";
  import { replaceState } from "$app/navigation";
  import DataTable from "$lib/components/DataTable.svelte";
  import { desk } from "$lib/desk.svelte";
  import { loadParties, loadStats, saveParty } from "$lib/queries";
  import type { Party } from "$lib/types";

  let rows = $state<Party[]>([]);
  let selected = $state<Party | null>(null);
  let modal = $state(false);
  let form = $state(blank());

  function blank(): Party {
    return { id: 0, name: "", contact_person: "", phone: "", email: "", gst_no: "", pan_no: "", address: "", branch_division: "" };
  }

  async function reload() {
    rows = await loadParties("");
  }
  $effect(() => {
    const record = Number(page.url.searchParams.get("record"));
    let active = true;
    loadParties("").then((data) => {
      if (!active) return;
      rows = data;
      const match = rows.find((row) => row.id === record);
      if (match) open({ ...match });
    });
    return () => { active = false; };
  });

  function open(row: Record<string, unknown>) {
    selected = row as unknown as Party;
    form = { ...selected };
    modal = true;
  }
  function add() {
    form = blank();
    modal = true;
  }
  function close() {
    modal = false;
    if (page.url.searchParams.has("record")) replaceState("/parties", {});
  }
  async function save(event: Event) {
    event.preventDefault();
    if (!form.name.trim()) return;
    const id = await saveParty({ ...form, id: form.id || undefined, name: form.name.trim() });
    close();
    await reload();
    const stats = await loadStats();
    desk.parties = stats.parties;
    selected = rows.find((row) => row.id === id) ?? selected;
  }

  const columns = [
    { key: "name", header: "Party", clip: true },
    { key: "branch_division", header: "Branch" },
    { key: "gst_no", header: "GSTIN", mono: true },
    { key: "address", header: "Address", clip: true },
  ];
</script>

<div class="page-head">
  <div>
    <h1>Parties</h1>
    <p class="lead">Click a row to edit it. New names stay in this list.</p>
  </div>
  <button class="btn primary" type="button" onclick={add}>Add party</button>
</div>

<DataTable {columns} {rows} onselect={open} />

{#if modal}
  <div class="modal-back" role="presentation" onclick={close}>
    <div class="modal" role="dialog" aria-label="Party details" tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={(event) => { if (event.key === "Escape") close(); }}>
    <form class="form" onsubmit={save}>
      <h2>{form.id ? "Edit party" : "Add party"}</h2>
      <label class="field">Name<input bind:value={form.name} required /></label>
      <label class="field">Branch<input bind:value={form.branch_division} /></label>
      <label class="field">GSTIN<input bind:value={form.gst_no} /></label>
      <label class="field">Phone<input bind:value={form.phone} /></label>
      <label class="field">Address<textarea rows="3" bind:value={form.address}></textarea></label>
      <div class="form-actions"><button class="btn" type="button" onclick={close}>Cancel</button><button class="btn primary" type="submit">Save</button></div>
    </form>
    </div>
  </div>
{/if}
