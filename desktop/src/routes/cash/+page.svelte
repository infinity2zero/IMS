<script lang="ts">
  import DataTable from "$lib/components/DataTable.svelte";
  import { prettyDate, rupees } from "$lib/money";
  import {
    billedInRange,
    deleteEnquiry,
    deleteExpense,
    deleteExtraIncome,
    loadEnquiries,
    loadExpenses,
    loadExtraIncomes,
    saveEnquiry,
    saveExpense,
    saveExtraIncome,
    type Expense,
    type ExtraIncome,
    type WorkEnquiry,
  } from "$lib/queries";

  type Tab = "expenses" | "income" | "enquiries";
  const expenseCategories = ["Raw Material", "Machine Repair & Spares", "Labour & Wages", "Electricity & Power", "Factory Rent", "Freight & Transport", "Consumables & Hardware", "Office & Admin", "Miscellaneous"];
  const incomeCategories = ["Local Repair Work (Non-GST)", "Cash Job Work", "Scrap & Metal Sales", "Non-GST Labour Services", "Miscellaneous Income"];
  const paymentModes = ["Cash", "UPI / Bank Transfer", "Cheque", "Credit Card", "Other"];
  const enquiryStatuses = [
    ["ENQUIRY_RECEIVED", "Enquiry received"],
    ["QUOTATION_SENT", "Quotation sent"],
    ["DEAL_CLOSED", "Deal closed"],
    ["IN_PROGRESS", "In progress"],
    ["COMPLETED", "Completed"],
    ["LOST_CANCELLED", "Lost"],
  ];

  let tab = $state<Tab>("expenses");
  let range = $state<"month" | "all">("month");
  let expenses = $state<Expense[]>([]);
  let incomes = $state<ExtraIncome[]>([]);
  let enquiries = $state<WorkEnquiry[]>([]);
  let billed = $state(0);
  let error = $state("");
  let editing = $state<Record<string, string> | null>(null);
  let removing = $state<{ id: number; label: string } | null>(null);

  function today() {
    return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  }
  function monthBounds() {
    const [year, month] = today().split("-");
    const last = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
    return { from: `${year}-${month}-01`, to: `${year}-${month}-${String(last).padStart(2, "0")}` };
  }
  function inRange(date: string) {
    if (range === "all") return true;
    const bounds = monthBounds();
    return date >= bounds.from && date <= bounds.to;
  }
  function paise(value: string) {
    const amount = Math.round(Number(value) * 100);
    if (!Number.isFinite(amount)) throw new Error("Enter the amount.");
    return amount;
  }

  async function reload() {
    const bounds = range === "all" ? { from: "", to: "" } : monthBounds();
    [expenses, incomes, enquiries, billed] = await Promise.all([
      loadExpenses(), loadExtraIncomes(), loadEnquiries(), billedInRange(bounds.from, bounds.to),
    ]);
  }

  $effect(() => {
    let active = true;
    reload().catch(() => { if (active) error = "The cash book could not be loaded."; });
    return () => { active = false; };
  });

  const shownExpenses = $derived(expenses.filter((row) => inRange(row.date)));
  const shownIncomes = $derived(incomes.filter((row) => inRange(row.date)));
  const shownEnquiries = $derived(enquiries.filter((row) => inRange(row.date)));
  const expenseTotal = $derived(shownExpenses.reduce((sum, row) => sum + row.amount_paise, 0));
  const incomeTotal = $derived(shownIncomes.reduce((sum, row) => sum + row.amount_paise, 0));

  function openNew() {
    error = "";
    const date = today();
    if (tab === "expenses") editing = { kind: "expense", date, category: expenseCategories[0], amount: "", description: "", payment_mode: "UPI / Bank Transfer", vendor_name: "", reference_no: "" };
    else if (tab === "income") editing = { kind: "income", date, source_category: incomeCategories[0], amount: "", description: "", payment_mode: "Cash", payer_name: "", reference_no: "" };
    else editing = { kind: "enquiry", date, party_name: "", phone: "", work_description: "", deal: "", advance: "0", closing_status: "ENQUIRY_RECEIVED", expected_closing_date: "", follow_up_notes: "", payment_mode: "Cash" };
  }

  function openRow(row: Record<string, unknown>) {
    error = "";
    if (tab === "expenses") {
      const item = row as unknown as Expense;
      editing = { kind: "expense", id: String(item.id), date: item.date, category: item.category, amount: (item.amount_paise / 100).toFixed(2), description: item.description, payment_mode: item.payment_mode, vendor_name: item.vendor_name, reference_no: item.reference_no };
    } else if (tab === "income") {
      const item = row as unknown as ExtraIncome;
      editing = { kind: "income", id: String(item.id), date: item.date, source_category: item.source_category, amount: (item.amount_paise / 100).toFixed(2), description: item.description, payment_mode: item.payment_mode, payer_name: item.payer_name, reference_no: item.reference_no };
    } else {
      const item = row as unknown as WorkEnquiry;
      editing = { kind: "enquiry", id: String(item.id), date: item.date, party_name: item.party_name, phone: item.phone, work_description: item.work_description, deal: (item.deal_paise / 100).toFixed(2), advance: (item.advance_paise / 100).toFixed(2), closing_status: item.closing_status, expected_closing_date: item.expected_closing_date, follow_up_notes: item.follow_up_notes, payment_mode: item.payment_mode };
    }
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!editing) return;
    error = "";
    try {
      const id = editing.id ? Number(editing.id) : undefined;
      if (editing.kind === "expense") {
        await saveExpense({ id, date: editing.date, category: editing.category, amount_paise: paise(editing.amount), description: editing.description, payment_mode: editing.payment_mode, vendor_name: editing.vendor_name, reference_no: editing.reference_no });
      } else if (editing.kind === "income") {
        await saveExtraIncome({ id, date: editing.date, source_category: editing.source_category, amount_paise: paise(editing.amount), description: editing.description, payment_mode: editing.payment_mode, payer_name: editing.payer_name, reference_no: editing.reference_no });
      } else {
        await saveEnquiry({ id, date: editing.date, party_name: editing.party_name, phone: editing.phone, work_description: editing.work_description, deal_paise: paise(editing.deal || "0"), advance_paise: paise(editing.advance || "0"), closing_status: editing.closing_status, expected_closing_date: editing.expected_closing_date, follow_up_notes: editing.follow_up_notes, payment_mode: editing.payment_mode });
      }
      editing = null;
      await reload();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "The entry could not be saved.";
    }
  }

  async function confirmDelete() {
    if (!removing) return;
    try {
      if (tab === "expenses") await deleteExpense(removing.id);
      else if (tab === "income") await deleteExtraIncome(removing.id);
      else await deleteEnquiry(removing.id);
      removing = null;
      await reload();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "The entry could not be deleted.";
    }
  }

  const expenseColumns = [
    { key: "when", header: "Date", sortKey: "date" },
    { key: "category", header: "Category", clip: true },
    { key: "vendor_name", header: "Paid to", clip: true },
    { key: "payment_mode", header: "Mode" },
    { key: "amount", header: "Amount", align: "right" as const, mono: true, sortKey: "amount_paise", sort: "number" as const },
  ];
  const incomeColumns = [
    { key: "when", header: "Date", sortKey: "date" },
    { key: "source_category", header: "Source", clip: true },
    { key: "payer_name", header: "Received from", clip: true },
    { key: "payment_mode", header: "Mode" },
    { key: "amount", header: "Amount", align: "right" as const, mono: true, sortKey: "amount_paise", sort: "number" as const },
  ];
  const enquiryColumns = [
    { key: "when", header: "Date", sortKey: "date" },
    { key: "party_name", header: "Party", clip: true },
    { key: "work_description", header: "Work", clip: true },
    { key: "deal", header: "Deal", align: "right" as const, mono: true },
    { key: "left", header: "Balance", align: "right" as const, mono: true },
    { key: "closing_status", header: "Status", chip: true },
  ];
</script>

<div class="page-head">
  <div>
    <h1>Cash book</h1>
    <p class="lead">Expenses, extra income, and work enquiries. GST bills stay on the Bills page.</p>
  </div>
  <button class="btn primary" type="button" onclick={openNew}>Add {tab === "expenses" ? "expense" : tab === "income" ? "income" : "enquiry"}</button>
</div>

<div class="filters">
  <div class="tabs">
    <button class="tab" class:on={tab === "expenses"} type="button" onclick={() => (tab = "expenses")}>Expenses</button>
    <button class="tab" class:on={tab === "income"} type="button" onclick={() => (tab = "income")}>Extra income</button>
    <button class="tab" class:on={tab === "enquiries"} type="button" onclick={() => (tab = "enquiries")}>Enquiries</button>
  </div>
  <div class="tabs">
    <button class="tab" class:on={range === "month"} type="button" onclick={() => { range = "month"; void reload(); }}>This month</button>
    <button class="tab" class:on={range === "all"} type="button" onclick={() => { range = "all"; void reload(); }}>All dates</button>
  </div>
</div>

<div class="cards">
  <div class="card"><div class="k">Expenses</div><div class="v">{rupees(expenseTotal, true)}</div></div>
  <div class="card"><div class="k">Extra income</div><div class="v">{rupees(incomeTotal, true)}</div></div>
  <div class="card"><div class="k">GST bills</div><div class="v">{rupees(billed, true)}</div></div>
  <div class="card"><div class="k">Net</div><div class="v">{rupees(billed + incomeTotal - expenseTotal, true)}</div></div>
</div>

{#if error}<p class="err" role="alert">{error}</p>{/if}

{#if tab === "expenses"}
  <DataTable columns={expenseColumns} rows={shownExpenses.map((row) => ({ ...row, when: prettyDate(row.date), amount: rupees(row.amount_paise) }))} onselect={openRow} ondelete={(row) => (removing = { id: Number(row.id), label: String(row.category) })} deleteLabel={(row) => `Delete expense ${row.category}`} />
{:else if tab === "income"}
  <DataTable columns={incomeColumns} rows={shownIncomes.map((row) => ({ ...row, when: prettyDate(row.date), amount: rupees(row.amount_paise) }))} onselect={openRow} ondelete={(row) => (removing = { id: Number(row.id), label: String(row.source_category) })} deleteLabel={(row) => `Delete income ${row.source_category}`} />
{:else}
  <DataTable columns={enquiryColumns} rows={shownEnquiries.map((row) => ({ ...row, when: prettyDate(row.date), deal: rupees(row.deal_paise), left: rupees(row.remaining_paise) }))} onselect={openRow} ondelete={(row) => (removing = { id: Number(row.id), label: String(row.party_name) })} deleteLabel={(row) => `Delete enquiry ${row.party_name}`} />
{/if}

{#if editing}
  <div class="modal-back" role="presentation" onclick={() => (editing = null)}>
    <div class="modal" role="dialog" aria-label="Cash book entry" tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={(event) => { if (event.key === "Escape") editing = null; }}>
      <form class="form" onsubmit={save}>
        <h2>{editing.id ? "Edit" : "Add"} {editing.kind === "expense" ? "expense" : editing.kind === "income" ? "income" : "enquiry"}</h2>
        <label class="field">Date<input type="date" bind:value={editing.date} required /></label>
        {#if editing.kind === "expense"}
          <label class="field">Category
            <select bind:value={editing.category}>{#each expenseCategories as category}<option>{category}</option>{/each}</select>
          </label>
          <label class="field">Amount<input bind:value={editing.amount} inputmode="decimal" required /></label>
          <label class="field">Paid to<input bind:value={editing.vendor_name} /></label>
        {:else if editing.kind === "income"}
          <label class="field">Source
            <select bind:value={editing.source_category}>{#each incomeCategories as category}<option>{category}</option>{/each}</select>
          </label>
          <label class="field">Amount<input bind:value={editing.amount} inputmode="decimal" required /></label>
          <label class="field">Received from<input bind:value={editing.payer_name} /></label>
        {:else}
          <label class="field">Party<input bind:value={editing.party_name} required /></label>
          <label class="field">Phone<input bind:value={editing.phone} /></label>
          <label class="field">Work<input bind:value={editing.work_description} required /></label>
          <label class="field">Deal amount<input bind:value={editing.deal} inputmode="decimal" required /></label>
          <label class="field">Advance<input bind:value={editing.advance} inputmode="decimal" /></label>
          <label class="field">Status
            <select bind:value={editing.closing_status}>{#each enquiryStatuses as status}<option value={status[0]}>{status[1]}</option>{/each}</select>
          </label>
          <label class="field">Expected close<input type="date" bind:value={editing.expected_closing_date} /></label>
          <label class="field">Follow-up<input bind:value={editing.follow_up_notes} /></label>
        {/if}
        {#if editing.kind !== "enquiry"}
          <label class="field">Payment
            <select bind:value={editing.payment_mode}>{#each paymentModes as mode}<option>{mode}</option>{/each}</select>
          </label>
          <label class="field">Reference<input bind:value={editing.reference_no} /></label>
          <label class="field">Note<input bind:value={editing.description} /></label>
        {:else}
          <label class="field">Payment
            <select bind:value={editing.payment_mode}>{#each paymentModes as mode}<option>{mode}</option>{/each}</select>
          </label>
        {/if}
        <div class="form-actions">
          <button class="btn" type="button" onclick={() => (editing = null)}>Cancel</button>
          <button class="btn primary" type="submit">Save</button>
        </div>
      </form>
    </div>
  </div>
{/if}

{#if removing}
  <div class="modal-back" role="presentation" onclick={() => (removing = null)}>
    <div class="modal" role="dialog" aria-label="Delete entry" tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={(event) => { if (event.key === "Escape") removing = null; }}>
      <h2>Delete {removing.label}</h2>
      <p>This removes the entry from the cash book. Bills and challans stay as they are.</p>
      <div class="form-actions">
        <button class="btn" type="button" onclick={() => (removing = null)}>Cancel</button>
        <button class="btn danger" type="button" onclick={confirmDelete}>Delete</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .cards { margin-bottom: 12px; }
</style>
