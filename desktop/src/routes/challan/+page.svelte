<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { getLocalTimeZone, parseDate, today, type DateValue } from "@internationalized/date";
  import Plus from "@lucide/svelte/icons/plus";
  import Trash2 from "@lucide/svelte/icons/trash-2";
  import DateField from "$lib/components/DateField.svelte";
  import PickField from "$lib/components/PickField.svelte";
  import { desk } from "$lib/desk.svelte";
  import { prettyDate, qty } from "$lib/money";
  import {
    loadChallan, loadDocumentTypes, loadItems, loadLines, loadOutwardMovements, loadParties, loadRelatedOutwards, loadStats,
    saveChallan, saveItem, saveParty, type DocumentType, type NewLine, type OutwardMovement,
  } from "$lib/queries";
  import type { CatalogItem, Challan, ChallanLine, Direction } from "$lib/types";

  type DraftLine = {
    key: string;
    original?: ChallanLine;
    refLineId: number | null;
    refGatePassNo: string;
    itemId: number | null;
    description: string;
    quantity: string;
    rate: string;
    hsn: string;
    category: string;
    grade: string;
    ident: string;
  };
  type Option = { value: string; label: string };

  const editParam = $derived(page.url.searchParams.get("edit"));
  const returnParam = $derived(page.url.searchParams.get("returnFrom"));
  const routeKey = $derived(JSON.stringify([editParam, returnParam]));
  const returnMode = $derived(returnParam !== null && editParam === null);

  let generation = 0;
  let nextLine = 0;
  let retry = $state(0);
  let loadedKey = $state("");
  let loadError = $state("");
  let formError = $state("");
  let notice = $state("");
  let adding = $state(false);
  let saving = $state(false);
  let saved = $state(false);
  let direction = $state<Direction>("INWARD");
  let date = $state<DateValue>();
  let gate = $state("");
  let po = $state("");
  let docType = $state("");
  let party = $state("");
  let parties = $state<Option[]>([]);
  let catalog = $state<CatalogItem[]>([]);
  let documentTypes = $state<DocumentType[]>([]);
  let record = $state<Challan | null>(null);
  let source = $state<Challan | null>(null);
  let sourceLines = $state<ChallanLine[]>([]);
  let outwards = $state<Challan[]>([]);
  let movements = $state<OutwardMovement[]>([]);
  let lines = $state<DraftLine[]>([]);
  let itemPickers = $state<Array<{ commitTyped: () => void } | undefined>>([]);

  const typeNames = $derived(documentTypes.filter((type) => type.direction === direction).map((type) => type.name));
  const catalogOptions = $derived(catalog.map((item) => ({ value: String(item.id), label: item.name })));
  const sourceById = $derived(new Map(sourceLines.map((line) => [line.id, line])));
  const movementsByLine = $derived(Map.groupBy(movements, (line) => line.line_id));
  const linkedMode = $derived(returnMode || (record?.direction === "OUTWARD" &&
    (record.reference_challan_id !== null || lines.some((line) => line.refLineId !== null))));
  const partyLocked = $derived(returnMode || !!record && (outwards.length > 0 || lines.some((line) => line.original?.ref_line_id != null)));
  const canStartReturn = $derived(record?.direction === "INWARD" && lines.some((line) => (line.original?.bal_qty_milli ?? 0) > 0));
  const loading = $derived(loadedKey !== routeKey);
  const backHref = $derived(returnMode && source ? `/challan?edit=${source.id}` : `/challans?dir=${direction}`);

  function idFromParam(param: string) {
    const id = Number(param);
    if (!/^[1-9]\d*$/.test(param) || !Number.isSafeInteger(id)) throw new Error("This challan link has an invalid ID.");
    return id;
  }

  function errorText(error: unknown, fallback: string) {
    return error instanceof Error ? error.message : typeof error === "string" && error.trim() ? error : fallback;
  }

  function defaultType(types: DocumentType[], dir: Direction) {
    const preferred = dir === "INWARD" ? "RECEIVED FOR REPAIR" : "RETURNED AFTER REPAIR";
    const names = types.filter((type) => type.direction === dir).map((type) => type.name);
    return names.includes(preferred) ? preferred : names[0] ?? "";
  }

  function blankLine(): DraftLine {
    return {
      key: `new-${++nextLine}`, refLineId: null, refGatePassNo: "", itemId: null, description: "",
      quantity: "1", rate: "0", hsn: "998717", category: "REPAIR", grade: "", ident: "",
    };
  }

  function existingLine(line: ChallanLine): DraftLine {
    return {
      key: `saved-${line.id}`, original: line, refLineId: line.ref_line_id, refGatePassNo: line.ref_gate_pass_no ?? "",
      itemId: line.item_id, description: line.description, quantity: String(line.qty_milli / 1000),
      rate: String(line.rate_paise / 100), hsn: line.hsn_sac ?? "", category: line.category ?? "",
      grade: line.grade ?? "", ident: line.ident_no ?? "",
    };
  }

  function returnLine(line: ChallanLine, header: Challan): DraftLine {
    return {
      ...existingLine(line), key: `source-${line.id}`, original: undefined, refLineId: line.id,
      refGatePassNo: header.gate_pass_no ?? "", quantity: "0",
    };
  }

  // Keep the original quantities when calculating capacity, even if a draft row is removed.
  let originalReturned = $state<Map<number, number>>(new Map());

  async function openForm(edit: string | null, returning: string | null, key: string, version: number) {
    loadedKey = "";
    loadError = formError = notice = "";
    saving = saved = adding = false;
    direction = returning === null ? "INWARD" : "OUTWARD";
    record = source = null;
    sourceLines = [];
    originalReturned = new Map();
    lines = [];
    outwards = [];
    movements = [];
    try {
      if (edit !== null && returning !== null) throw new Error("Open either an existing challan or a new return, not both.");
      const id = edit !== null ? idFromParam(edit) : returning !== null ? idFromParam(returning) : null;
      const [partyRows, itemRows, types, header, storedLines] = await Promise.all([
        loadParties(""), loadItems(""), loadDocumentTypes(),
        id === null ? null : loadChallan(id), id === null ? [] : loadLines(id),
      ]);
      if (id !== null && !header) throw new Error("Challan not found. It may have been removed.");
      if (returning !== null && header?.direction !== "INWARD") throw new Error("A return must start from an inward challan.");

      const existing = edit === null ? null : header;
      const newReturn = returning === null ? null : header;
      const refId = existing?.direction === "OUTWARD" ? existing.reference_challan_id : null;
      const [refHeader, refLines, related, movementRows] = await Promise.all([
        refId == null ? newReturn : loadChallan(refId),
        refId == null ? (newReturn ? storedLines : []) : loadLines(refId),
        existing?.direction === "INWARD" ? loadRelatedOutwards(existing.id) : [],
        existing?.direction === "INWARD" ? loadOutwardMovements(existing.id) : [],
      ]);
      if (version !== generation) return;

      const inward = refHeader?.direction === "INWARD" ? refHeader : null;
      const inwardLines = inward ? refLines : [];
      const drafts = existing ? storedLines.map(existingLine) : [];
      const totals = new Map<number, number>();
      if (existing?.direction === "OUTWARD") {
        for (const line of storedLines) {
          if (line.ref_line_id !== null) {
            totals.set(line.ref_line_id, (totals.get(line.ref_line_id) ?? 0) + line.qty_milli);
          }
        }
      }
      if (inward && (newReturn || inward.party_id === existing?.party_id)) {
        for (const line of inwardLines) {
          if (!totals.has(line.id) && line.bal_qty_milli > 0) drafts.push(returnLine(line, inward));
        }
      }

      parties = partyRows.map((row) => ({ value: String(row.id), label: row.name }));
      if (header && !parties.some((option) => option.value === String(header.party_id))) {
        parties = [...parties, { value: String(header.party_id), label: header.party_name ?? `Party ${header.party_id}` }];
      }
      catalog = itemRows;
      documentTypes = types;
      record = existing;
      source = inward;
      sourceLines = inwardLines;
      originalReturned = totals;
      outwards = related;
      movements = movementRows;
      direction = newReturn ? "OUTWARD" : existing?.direction ?? "INWARD";
      if (existing) {
        try {
          date = parseDate(existing.date.slice(0, 10));
        } catch {
          date = undefined;
        }
      } else {
        date = today(getLocalTimeZone());
      }
      gate = header?.gate_pass_no ?? "";
      po = header?.po_no ?? "";
      docType = existing?.doc_type ?? defaultType(types, direction);
      party = header ? String(header.party_id) : "";
      lines = drafts.length || newReturn || refId != null ? drafts : [blankLine()];
    } catch (error) {
      if (version === generation) loadError = errorText(error, "The challan form could not be loaded.");
    } finally {
      if (version === generation) loadedKey = key;
    }
  }

  $effect(() => {
    retry;
    void openForm(editParam, returnParam, routeKey, ++generation);
    return () => { generation++; };
  });

  function selectDirection(event: Event & { currentTarget: HTMLSelectElement }) {
    direction = event.currentTarget.value === "OUTWARD" ? "OUTWARD" : "INWARD";
    docType = defaultType(documentTypes, direction);
    formError = "";
  }

  function pickerValue(line: DraftLine) {
    if (!line.description) return "";
    const match = catalog.find((item) => item.id === line.itemId);
    return match?.name === line.description ? String(match.id) : line.key;
  }

  function pickerOptions(line: DraftLine) {
    return pickerValue(line) === line.key ? [{ value: line.key, label: line.description }, ...catalogOptions] : catalogOptions;
  }

  function selectItem(line: DraftLine, value: string) {
    if (value === pickerValue(line)) return;
    const item = catalog.find((entry) => String(entry.id) === value);
    if (!item) return;
    line.itemId = item.id;
    line.description = item.name;
    if (!line.original) {
      line.hsn = item.hsn_sac;
      line.category = item.category;
      line.rate = String(item.default_rate_paise / 100);
      line.grade = item.grade ?? "";
    }
  }

  function defaults() {
    return direction === "OUTWARD" && docType === "NEW ITEM"
      ? { category: "NEW_ITEM", hsn: "8448" }
      : { category: "REPAIR", hsn: "998717" };
  }

  function useText(line: DraftLine, name: string) {
    line.itemId = null;
    line.description = name;
    if (!line.original) Object.assign(line, defaults());
  }

  async function refreshStats() {
    try {
      const stats = await loadStats();
      desk.parties = stats.parties;
      desk.items = stats.items;
      desk.challans = stats.challans;
      desk.openJobs = stats.open_jobs;
    } catch {
      // The write already succeeded; stale counts are refreshed on the next visit.
    }
  }

  async function addParty(name: string) {
    if (adding || saving || saved || loading) return;
    const version = generation;
    adding = true;
    formError = notice = "";
    try {
      const id = await saveParty({ name, contact_person: "", phone: "", email: "", gst_no: "", pan_no: "", address: "", branch_division: "" });
      if (version === generation) {
        parties = [...parties, { value: String(id), label: name }];
        party = String(id);
        notice = `${name} added to parties.`;
      }
      void refreshStats();
    } catch (error) {
      if (version === generation) formError = errorText(error, "The party could not be added.");
    } finally {
      if (version === generation) adding = false;
    }
  }

  // Parse directly into thousandths/paise, rejecting exponent notation and silent rounding.
  function readUnits(text: string, precision: number) {
    const match = /^(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(text.trim());
    if (!match) return null;
    const decimals = match[2] ?? match[3] ?? "";
    if (decimals.length > precision) return null;
    const result = Number((match[1] ?? "0") + decimals.padEnd(precision, "0"));
    return Number.isSafeInteger(result) && result <= 1_000_000_000_000 ? result : null;
  }

  async function addItem(line: DraftLine, name: string) {
    if (adding || saving || saved || loading) return;
    formError = notice = "";
    const rate = readUnits(line.rate, 2);
    if (rate === null) {
      formError = "Enter a valid rate before adding an item to the catalog.";
      return;
    }
    const version = generation;
    const { category, hsn } = defaults();
    const input = { name, hsn_sac: hsn, category, default_rate_paise: rate, grade: "" };
    adding = true;
    try {
      const id = await saveItem(input);
      if (version === generation) {
        catalog = [...catalog, { ...input, id, usage_count: 0 }];
        selectItem(line, String(id));
        notice = `${name} added to the catalog.`;
      }
      void refreshStats();
    } catch (error) {
      if (version === generation) formError = errorText(error, "The item could not be added.");
    } finally {
      if (version === generation) adding = false;
    }
  }

  function cap(sourceId: number) {
    const inward = sourceById.get(sourceId);
    return inward ? Math.max(0, inward.bal_qty_milli) + (originalReturned.get(sourceId) ?? 0) : null;
  }

  function returnedQty(line: DraftLine) {
    return direction === "INWARD" && line.original ? Math.max(0, line.original.qty_milli - line.original.bal_qty_milli) : 0;
  }

  function qtyLocked(line: DraftLine) {
    return linkedMode && (line.refLineId === null || !sourceById.has(line.refLineId));
  }

  function removeLine(line: DraftLine) {
    if (line.refLineId !== null) {
      if (!qtyLocked(line)) line.quantity = "0";
    } else {
      lines = lines.filter((entry) => entry.key !== line.key);
      if (!lines.length) lines = [blankLine()];
    }
  }

  function prepareLines(): NewLine[] {
    const result: NewLine[] = [];
    const totals = new Map<number, number>();
    for (const [index, line] of lines.entries()) {
      const isReturn = direction === "OUTWARD" && line.refLineId !== null;
      if (!line.original && !line.description && line.quantity === "1" && line.rate === "0") continue;
      const number = index + 1;
      const amount = isReturn && !line.quantity.trim() ? 0 : readUnits(line.quantity, 3);
      if (isReturn && amount === 0) continue;
      if (!line.description.trim()) throw new Error(`Choose or enter an item on line ${number}.`);
      if (amount === null || amount === 0) throw new Error(`Enter a positive quantity with up to 3 decimal places on line ${number}.`);
      if (amount < returnedQty(line) && amount !== line.original?.qty_milli) {
        throw new Error(`Line ${number} cannot be reduced below its returned quantity of ${qty(returnedQty(line))}.`);
      }
      const rate = readUnits(line.rate, 2);
      if (rate === null) throw new Error(`Enter a non-negative rate with up to 2 decimal places on line ${number}.`);
      if (isReturn && line.refLineId !== null) {
        const total = (totals.get(line.refLineId) ?? 0) + amount;
        const maximum = cap(line.refLineId);
        if (maximum !== null && total > maximum) throw new Error(`Line ${number} exceeds the available return quantity of ${qty(maximum)} for ${line.description}.`);
        totals.set(line.refLineId, total);
      }
      result.push({
        id: line.original?.id, description: line.description, qty: amount / 1000, rateRupees: rate / 100,
        hsn_sac: line.hsn, category: line.category, grade: line.grade, ident_no: line.ident, item_id: line.itemId,
        refLineId: line.refLineId, refGatePassNo: line.refGatePassNo,
      });
    }
    if (!result.length) {
      throw new Error(linkedMode ? "Enter a return quantity for at least one item." : "Add at least one item.");
    }
    return result;
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (adding || saving || saved || loading || loadError) return;
    formError = notice = "";
    const version = generation;
    try {
      const iso = date?.toString();
      if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new Error("Enter a valid challan date.");
      if (!party) throw new Error("Choose a party, or add the typed name.");
      if (!docType.trim()) throw new Error("Choose a document type for this direction.");
      for (const picker of itemPickers.slice(0, lines.length)) picker?.commitTyped();
      const ready = prepareLines();
      saving = true;
      const destination = `/challans?dir=${direction}${!record && direction === "INWARD" ? "&status=OPEN" : ""}`;
      await saveChallan({
        id: record?.id, direction, partyId: Number(party), date: iso, gatePass: gate, docType, poNo: po,
        referenceChallanId: returnMode ? source?.id : record?.reference_challan_id, lines: ready,
      });
      void refreshStats();
      if (version !== generation) return;
      saved = true;
      notice = "Challan saved.";
      await goto(destination);
    } catch (error) {
      if (version === generation) {
        formError = saved ? "Challan saved, but the list could not be opened." : errorText(error, "The challan could not be saved.");
      }
    } finally {
      if (version === generation) saving = false;
    }
  }
</script>

<div class="page-head">
  <div>
    <a class="back" href={backHref}>← {returnMode && source ? "Back to inward" : "Back to challans"}</a>
    <h1>{editParam !== null ? `Edit challan${record ? ` ${record.challan_no}` : ""}` : returnMode ? "New return challan" : "New challan"}</h1>
    <p class="lead">{returnMode ? "Enter the quantities going out now. Leave a quantity at zero to skip that item." : "Search for a party or item, or add a new one from the search options."}</p>
  </div>
</div>

{#if loading}
  <p class="panel empty" role="status">Loading challan form…</p>
{:else if loadError}
  <div class="panel empty">
    <p class="err" role="alert">{loadError}</p>
    <button class="btn retry" type="button" onclick={() => retry++}>Retry</button>
  </div>
{:else}
  {#key routeKey}
    <form class="panel challan-form" onsubmit={save} novalidate>
      {#if source}
        <div class="reference">
          <strong>Source inward: <a href={`/challan?edit=${source.id}`}>Challan {source.challan_no}</a></strong>
          <span>{source.party_name} · {prettyDate(source.date)}{source.gate_pass_no ? ` · Gate pass ${source.gate_pass_no}` : ""}</span>
        </div>
      {:else if linkedMode}
        <p class="reference">The inward source could not be loaded. Quantities without a verifiable source cannot be changed here.</p>
      {:else if direction === "OUTWARD" && !record}
        <p class="reference">Returning items from an inward challan? <a href="/challans?dir=INWARD">Open that inward challan</a> and choose Start new return to update its balance.</p>
      {/if}

      <fieldset disabled={saving || saved}>
        <div class="header-fields">
          <label class="field">Direction
            <select class="control" value={direction} onchange={selectDirection} disabled={record !== null || returnMode}>
              <option value="INWARD">Inward</option><option value="OUTWARD">Outward</option>
            </select>
          </label>
          <DateField label="Date" bind:value={date} disabled={saving || saved} required />
          <label class="field">Gate pass<input class="control" bind:value={gate} /></label>
          <label class="field">PO no.<input class="control" bind:value={po} /></label>
          <label class="field wide">Document type
            <select class="control" bind:value={docType}>
              {#if !typeNames.length && !docType}<option value="">No document types configured</option>{/if}
              {#if docType && !typeNames.includes(docType)}<option value={docType}>{docType} (saved type)</option>{/if}
              {#each typeNames as name (name)}<option value={name}>{name}</option>{/each}
            </select>
          </label>
          <div class="wide">
            <PickField label="Party" placeholder="Search party" options={parties} value={party}
              onSelect={(value) => (party = value)} onAdd={addParty} disabled={saving || saved || adding || partyLocked} busy={adding} />
          </div>
        </div>

        <div class="items-head">
          <h2>Items</h2>
          {#if !linkedMode}
            <button type="button" class="btn" onclick={() => (lines = [...lines, blankLine()])} disabled={adding}>
              <Plus size={14} aria-hidden="true" /> Add line
            </button>
          {:else if returnMode && lines.length}
            <button type="button" class="btn" onclick={() => {
              for (const line of lines) if (line.refLineId !== null) line.quantity = String((cap(line.refLineId) ?? 0) / 1000);
            }}>Fill pending quantities</button>
          {/if}
        </div>

        {#if !lines.length}
          <p class="hint">{returnMode ? "No quantities are pending on this inward challan." : "There are no item lines to edit."}</p>
        {:else}
          <div class="line-scroll">
            <table class="data challan-lines">
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  {#if linkedMode}<th scope="col" class="right">Max return</th>{/if}
                  {#if record?.direction === "INWARD"}<th scope="col" class="right">Returned</th><th scope="col" class="right">Pending</th>{/if}
                  <th scope="col" class="right">{linkedMode ? "Return qty" : "Qty"}</th>
                  <th scope="col" class="right">Rate ₹</th>
                  {#if !linkedMode}<th scope="col"><span class="sr-only">Actions</span></th>{/if}
                </tr>
              </thead>
              <tbody>
                {#each lines as line, index (line.key)}
                  {@const ref = line.refLineId === null ? undefined : sourceById.get(line.refLineId)}
                  <tr>
                    <td class="item-cell">
                      {#if linkedMode || returnedQty(line) > 0}
                        <span class="item-name">{line.description}</span>
                      {:else}
                        <PickField label={`Item on line ${index + 1}`} hideLabel placeholder="Search item"
                          bind:this={itemPickers[index]}
                          options={pickerOptions(line)} value={pickerValue(line)} onSelect={(value) => selectItem(line, value)}
                          onAdd={(name) => addItem(line, name)} onUseText={(name) => useText(line, name)}
                          disabled={saving || saved || adding} busy={adding} />
                      {/if}
                      {#if line.ident || line.grade}<span class="line-detail">{[line.ident, line.grade].filter(Boolean).join(" · ")}</span>{/if}
                      {#if linkedMode && !ref}
                        <span class="line-detail">{line.refLineId === null ? "Legacy line — no exact inward item link" : "Exact inward item could not be loaded"}</span>
                      {:else if ref && ref.description !== line.description}
                        <span class="line-detail">Inward item: {ref.description}</span>
                      {/if}
                    </td>
                    {#if linkedMode}
                      <td class="right limit">
                        {#if ref}
                          {qty(cap(ref.id) ?? 0)}
                          {#if !returnMode}<span class="line-detail">{qty(ref.bal_qty_milli)} pending</span>{/if}
                        {:else}—{/if}
                      </td>
                    {/if}
                    {#if record?.direction === "INWARD"}
                      <td class="right limit">
                        {line.original ? qty(returnedQty(line)) : "—"}
                        {#each (line.original ? movementsByLine.get(line.original.id) ?? [] : []) as movement (movement.outward_id)}
                          <a class="movement" href={`/challan?edit=${movement.outward_id}`} title={`Edit outward challan ${movement.challan_no}`}>
                            <span class="mono">{movement.challan_no}</span> · {qty(movement.qty_milli)}
                          </a>
                        {/each}
                      </td>
                      <td class="right limit">{line.original ? qty(line.original.bal_qty_milli) : "—"}</td>
                    {/if}
                    <td class="number-cell">
                      <input class="control numeric" bind:value={line.quantity} inputmode="decimal"
                        aria-label={`Quantity on line ${index + 1}`} readonly={qtyLocked(line)} />
                    </td>
                    <td class="number-cell">
                      <input class="control numeric" bind:value={line.rate} inputmode="decimal" aria-label={`Rate in rupees on line ${index + 1}`} />
                    </td>
                    {#if !linkedMode}
                      <td class="actions-cell">
                        <button class="btn remove" type="button" aria-label={`Remove line ${index + 1}`}
                          title="Remove line" disabled={adding || returnedQty(line) > 0} onclick={() => removeLine(line)}>
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </td>
                    {/if}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </fieldset>

      {#if record?.direction === "INWARD"}
        <section class="reference returns" aria-label="Linked outward challans">
          <div>
            <h2>Linked outward challans</h2>
            {#if outwards.length}
              <ul>
                {#each outwards as outward (outward.id)}
                  <li><a href={`/challan?edit=${outward.id}`}>Challan {outward.challan_no}</a> <span>· {prettyDate(outward.date)}</span></li>
                {/each}
              </ul>
            {:else}
              <p>No linked outward challans yet.</p>
            {/if}
          </div>
          {#if canStartReturn}
            <a class="btn" href={`/challan?returnFrom=${record.id}`}>Start new return</a>
          {/if}
        </section>
      {/if}

      <div class="form-actions">
        <button class="btn primary" type="submit" disabled={adding || saving || saved || !lines.length || !docType}>
          {saving ? "Saving…" : saved ? "Saved" : record ? "Save changes" : "Save challan"}
        </button>
        {#if formError}<p class="err" role="alert">{formError}</p>{:else if notice}<p class="hint" role="status">{notice}</p>{/if}
        {#if !docType}<p class="hint">Configure a document type in Settings before saving.</p>{/if}
      </div>
    </form>
  {/key}
{/if}

<style>
  .challan-form { display: grid; gap: 14px; padding: 14px; }
  fieldset { display: grid; gap: 12px; min-width: 0; padding: 0; margin: 0; border: 0; }
  .header-fields { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px 12px; }
  .wide { grid-column: span 2; min-width: 0; }
  .challan-form .control {
    width: 100%; height: var(--control-height, 34px); padding: 0 8px; min-width: 0;
    border: 1px solid var(--line); border-radius: var(--control-radius, 6px);
    background: var(--field-bg, var(--bg)); color: var(--ink);
  }
  .control:focus-visible { outline: 1px solid var(--brand); outline-offset: -1px; }
  .control:disabled, .control:read-only:not(select), button:disabled { opacity: .65; cursor: default; }
  .items-head, .form-actions, .returns { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .items-head, .returns { justify-content: space-between; }
  .form-actions p, .returns p { margin: 0; }
  .items-head .btn { display: inline-flex; align-items: center; gap: 4px; }
  .reference { display: grid; gap: 3px; margin: 0; padding: 9px 10px; border: 1px solid var(--line); border-radius: var(--control-radius, 6px); background: var(--field-bg, var(--bg)); }
  .reference span, .reference p, .line-detail { color: var(--muted); }
  .reference a:not(.btn) { color: var(--brand); text-decoration: underline; text-underline-offset: 2px; }
  .reference.returns { display: flex; }
  .returns h2 { margin-bottom: 4px; }
  .returns ul { display: flex; flex-wrap: wrap; gap: 4px 14px; padding: 0; margin: 0; list-style: none; }
  .line-scroll { overflow-x: auto; }
  .challan-lines td { height: auto; padding: 5px 8px; }
  .challan-lines th { padding: 0 8px; }
  .challan-lines .item-cell { min-width: 175px; white-space: normal; }
  .line-detail { display: block; margin-top: 2px; font-size: 11px; }
  .movement { display: block; color: var(--brand); font-size: 11px; text-decoration: underline; text-underline-offset: 2px; }
  .item-name { display: block; overflow-wrap: anywhere; }
  .number-cell { width: 90px; min-width: 74px; }
  .numeric { text-align: right; }
  .limit, .actions-cell { width: 1%; }
  .remove {
    display: grid; place-items: center; padding: 0; width: var(--control-height, 34px);
    height: var(--control-height, 34px); border-radius: var(--control-radius, 6px);
  }
  .remove:not(:disabled):hover { color: var(--danger); }
  .retry { margin-top: 8px; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  @media (max-width: 880px) {
    .header-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .wide { grid-column: span 1; }
  }
</style>
