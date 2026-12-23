<script lang="ts">
  import ArrowDown from "@lucide/svelte/icons/arrow-down";
  import ArrowUp from "@lucide/svelte/icons/arrow-up";
  import Calendar from "@lucide/svelte/icons/calendar";
  import Pencil from "@lucide/svelte/icons/pencil";
  import Trash2 from "@lucide/svelte/icons/trash-2";
  import {
    createPaginatedRowModel,
    createSortedRowModel,
    createTable,
    FlexRender,
    rowPaginationFeature,
    rowSortingFeature,
    tableFeatures,
    type SortingState,
  } from "@tanstack/svelte-table";

  type Row = { id?: number; [key: string]: unknown };
  interface Col {
    key: string;
    header: string;
    align?: "left" | "right";
    mono?: boolean;
    clip?: boolean;
    chip?: boolean;
    sort?: "text" | "number";
    sortKey?: string;
    pin?: "left" | "right";
    href?: (row: Row) => string | undefined;
  }

  let {
    rows,
    columns,
    onselect,
    onopen,
    editHref,
    onedit,
    editLabel,
    ondate,
    dateLabel,
    ondelete,
    deleteLabel,
    pinEdit = false,
  }: {
    rows: object[];
    columns: Col[];
    onselect?: (row: Row) => void;
    onopen?: (row: Row) => void;
    editHref?: (row: Row) => string;
    onedit?: (row: Row) => void;
    editLabel?: (row: Row) => string;
    ondate?: (row: Row) => void;
    dateLabel?: (row: Row) => string;
    ondelete?: (row: Row) => void;
    deleteLabel?: (row: Row) => string;
    pinEdit?: boolean;
  } = $props();

  const tones: Record<string, string> = {
    OPEN: "open",
    PARTIAL: "partial",
    RETURNED: "returned",
    PENDING: "pending",
    PAID: "paid",
    INWARD: "inward",
    OUTWARD: "outward",
    REPAIR: "open",
    NEW_ITEM: "partial",
    ENQUIRY_RECEIVED: "open",
    QUOTATION_SENT: "partial",
    DEAL_CLOSED: "inward",
    IN_PROGRESS: "partial",
    COMPLETED: "returned",
    LOST_CANCELLED: "pending",
    ACTIVE: "returned",
    INACTIVE: "pending",
    PRESENT: "returned",
    HALF_DAY: "partial",
    OVERTIME: "inward",
    ABSENT: "pending",
    LEAVE: "open",
  };
  const labels: Record<string, string> = {
    OPEN: "Open",
    PARTIAL: "Partial",
    RETURNED: "Returned",
    PENDING: "Pending",
    PAID: "Paid",
    INWARD: "Inward",
    OUTWARD: "Outward",
    REPAIR: "Repair",
    NEW_ITEM: "New item",
    ENQUIRY_RECEIVED: "Enquiry received",
    QUOTATION_SENT: "Quotation sent",
    DEAL_CLOSED: "Deal closed",
    IN_PROGRESS: "In progress",
    COMPLETED: "Completed",
    LOST_CANCELLED: "Lost",
    ACTIVE: "Active",
    INACTIVE: "Inactive",
    PRESENT: "Present",
    HALF_DAY: "Half day",
    OVERTIME: "Overtime",
    ABSENT: "Absent",
    LEAVE: "Paid leave",
  };

  let pageIndex = $state(0);
  let pageSizeValue = $state("10");
  let sorting = $state<SortingState>([]);
  let query = $state("");
  const pageSize = $derived(Number(pageSizeValue) || 10);
  const needle = $derived(query.trim().toLowerCase());
  const filtered = $derived.by(() => {
    if (!needle) return rows;
    return rows.filter((row) => {
      const record = row as Row;
      return columns.some((col) => {
        const raw = String(record[col.key] ?? "");
        const label = labels[raw] ?? raw;
        const extra = col.sort === "number" || !col.sortKey ? "" : String(record[col.sortKey] ?? "");
        return `${raw} ${label} ${extra}`.toLowerCase().includes(needle);
      });
    });
  });
  const pageSizes = ["10", "20", "30", "40", "50"];

  function compare(left: unknown, right: unknown, numeric: boolean) {
    if (numeric) return (Number(left) || 0) - (Number(right) || 0);
    return String(left ?? "").localeCompare(String(right ?? ""), "en", { numeric: true, sensitivity: "base" });
  }

  const features = tableFeatures({
    rowSortingFeature,
    rowPaginationFeature,
    sortedRowModel: createSortedRowModel(),
    paginatedRowModel: createPaginatedRowModel(),
  });
  const defs = $derived(
    columns.map((col) => ({
      accessorKey: col.key,
      header: col.header,
      sortingFn: (left: { original: Row }, right: { original: Row }) => {
        const key = col.sortKey ?? col.key;
        return compare(left.original[key], right.original[key], col.sort === "number");
      },
      cell: (info: { getValue: () => unknown }) => String(info.getValue() ?? ""),
    })),
  );

  const table = createTable({
    features,
    autoResetPageIndex: false,
    get columns() {
      return defs as never;
    },
    get data() {
      return filtered;
    },
    state: {
      get sorting() {
        return sorting;
      },
      get pagination() {
        return { pageIndex: Math.min(pageIndex, Math.max(0, Math.ceil(filtered.length / pageSize) - 1)), pageSize };
      },
    },
    onSortingChange: (updater) => {
      sorting = typeof updater === "function" ? updater(sorting) : updater;
      pageIndex = 0;
    },
    onPaginationChange: (updater) => {
      const current = { pageIndex, pageSize };
      const next = typeof updater === "function" ? updater(current) : updater;
      pageIndex = next.pageIndex;
      if (next.pageSize) pageSizeValue = String(next.pageSize);
    },
  });

  const pageCount = $derived(Math.max(1, Math.ceil(filtered.length / pageSize)));
  const safeIndex = $derived(Math.min(pageIndex, pageCount - 1));
  const model = $derived.by(() => {
    void safeIndex;
    void pageSize;
    void sorting;
    void filtered.length;
    void needle;
    return table.getRowModel();
  });

  const marks = $derived.by(() => {
    const current = safeIndex;
    const count = pageCount;
    if (count <= 7) return Array.from({ length: count }, (_, index) => index);
    const keep = new Set([0, count - 1, current, current - 1, current + 1, current - 2, current + 2]);
    const sorted = [...keep].filter((index) => index >= 0 && index < count).sort((a, b) => a - b);
    const out: Array<number | "…"> = [];
    let previous = -1;
    for (const index of sorted) {
      if (previous >= 0 && index - previous > 1) out.push("…");
      out.push(index);
      previous = index;
    }
    return out;
  });

  function go(index: number) {
    pageIndex = Math.min(Math.max(0, index), pageCount - 1);
  }

  function changeSize(event: Event) {
    pageSizeValue = (event.target as HTMLSelectElement).value;
    pageIndex = 0;
  }
</script>

<div class="panel">
  <div class="table-bar">
    <input class="table-search" type="search" placeholder="Search this table" aria-label="Search this table" bind:value={query} oninput={() => (pageIndex = 0)} />
  </div>
  {#if filtered.length === 0}
    <p class="empty">{rows.length === 0 ? "Nothing in this list." : "Nothing matches this search."}</p>
  {:else}
    <div class="table-scroll">
      <table class="data">
        <thead>
          {#each table.getHeaderGroups() as headerGroup (headerGroup.id)}
            <tr>
              {#each headerGroup.headers as header, index (header.id)}
                {@const column = columns[index]}
                {@const direction = header.column.getIsSorted()}
                <th class:right={column?.align === "right"} class:pin-left={column?.pin === "left"} class:pin-right={column?.pin === "right"} aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none"}>
                  <button type="button" class="sort" onclick={header.column.getToggleSortingHandler()}>
                    {column?.header}
                    <span class="sorter" class:on={!!direction} aria-hidden="true">
                      {#if direction === "desc"}
                        <ArrowDown size={14} strokeWidth={2.25} />
                      {:else}
                        <ArrowUp size={14} strokeWidth={2.25} />
                      {/if}
                    </span>
                  </button>
                </th>
              {/each}
              {#if editHref || onedit || ondate || ondelete}<th class="right" class:pin-right={pinEdit}>{ondelete || ondate ? "Actions" : "Edit"}</th>{/if}
            </tr>
          {/each}
        </thead>
        <tbody>
          {#each model.rows as row (row.id)}
            {@const original = row.original as Row}
            {@const cells = (row as unknown as { getAllCells: () => { id: string }[] }).getAllCells()}
            <tr onclick={(event) => {
              if (!(event.target as Element).closest("a, button")) onselect?.(original);
            }} ondblclick={(event) => {
              if (!(event.target as Element).closest("a, button")) (onopen ?? onselect)?.(original);
            }}>
              {#each cells as cell, index (cell.id)}
                {@const column = columns[index]}
                {@const raw = String(original[column?.key] ?? "")}
                {@const destination = column?.href?.(original)}
                <td class:right={column?.align === "right"} class:mono={column?.mono} class:clip={column?.clip} class:pin-left={column?.pin === "left"} class:pin-right={column?.pin === "right"}>
                  {#if destination}
                    <a href={destination}>{labels[raw] ?? raw}</a>
                  {:else if column?.chip}
                    <span class="chip {tones[raw] ?? ""}">{labels[raw] ?? raw}</span>
                  {:else}
                    <FlexRender cell={cell as never} />
                  {/if}
                </td>
              {/each}
              {#if editHref || onedit || ondate || ondelete}
                <td class="right" class:pin-right={pinEdit}>
                  <span class="row-actions">
                    {#if editHref}
                      <a class="btn icon" href={editHref(original)} title="Edit challan" aria-label={editLabel?.(original) ?? `Edit challan ${original.challan_no}`}><Pencil size={15} /></a>
                    {:else if onedit}
                      <button type="button" class="btn icon" title="Edit payment" aria-label={editLabel?.(original) ?? "Edit payment"} onclick={() => onedit?.(original)}><Pencil size={15} /></button>
                    {/if}
                    {#if ondate}
                      <button type="button" class="btn icon" title="Change date" aria-label={dateLabel?.(original) ?? "Change date"} onclick={() => ondate(original)}><Calendar size={15} /></button>
                    {/if}
                    {#if ondelete}
                      <button type="button" class="btn icon danger" title={deleteLabel?.(original) ?? "Delete"} aria-label={deleteLabel?.(original) ?? "Delete"} onclick={() => ondelete(original)}><Trash2 size={15} /></button>
                    {/if}
                  </span>
                </td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <div class="pager">
      <span>{needle ? `${filtered.length} of ${rows.length} rows` : `${rows.length} rows`}</span>
      <div class="pages">
        <button type="button" disabled={safeIndex === 0} onclick={() => go(0)} aria-label="First page">&lt;&lt;</button>
        <button type="button" disabled={safeIndex === 0} onclick={() => go(safeIndex - 1)} aria-label="Previous page">&lt;</button>
        {#each marks as mark, index (index)}
          {#if mark === "…"}
            <span class="gap">…</span>
          {:else}
            <button type="button" class:on={mark === safeIndex} onclick={() => go(mark)}>{mark + 1}</button>
          {/if}
        {/each}
        <button type="button" disabled={safeIndex >= pageCount - 1} onclick={() => go(safeIndex + 1)} aria-label="Next page">&gt;</button>
        <button type="button" disabled={safeIndex >= pageCount - 1} onclick={() => go(pageCount - 1)} aria-label="Last page">&gt;&gt;</button>
        <select bind:value={pageSizeValue} onchange={changeSize} aria-label="Rows per page">
          {#each pageSizes as size (size)}
            <option value={size} selected={pageSizeValue === size}>{size}</option>
          {/each}
        </select>
      </div>
    </div>
  {/if}
</div>
