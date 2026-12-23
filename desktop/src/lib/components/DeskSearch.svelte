<script lang="ts">
  import { Dialog } from "bits-ui";
  import { goto } from "$app/navigation";
  import Search from "@lucide/svelte/icons/search";
  import X from "@lucide/svelte/icons/x";
  import { resultHref, searchDesk, type SearchResult } from "$lib/search";

  let open = $state(false);
  let term = $state("");
  let results = $state<SearchResult[]>([]);
  let selected = $state(0);
  let busy = $state(false);
  let error = $state("");
  let input = $state<HTMLInputElement>();
  const shortcut = typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "⌘ K" : "Ctrl K";

  $effect(() => {
    if (!open) return;
    const query = term.trim();
    results = [];
    selected = 0;
    error = "";
    busy = Boolean(query);
    if (!query) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const found = await searchDesk(query);
        if (active) results = found;
      } catch {
        if (active) error = "Search is unavailable. Try again.";
      } finally {
        if (active) busy = false;
      }
    }, 140);
    return () => { active = false; clearTimeout(timer); };
  });

  function choose(result: SearchResult) {
    open = false;
    term = "";
    void goto(resultHref(result));
  }

  function navigate(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      open = true;
    }
  }

  function selectKey(event: KeyboardEvent) {
    if (!results.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      selected = (selected + (event.key === "ArrowDown" ? 1 : results.length - 1)) % results.length;
      document.getElementById(`desk-result-${selected}`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(results[selected]);
    }
  }
</script>

<svelte:window onkeydown={navigate} />

<Dialog.Root bind:open>
  <Dialog.Trigger class="search-trigger"><Search size={16} /><span>Search the workspace</span><kbd>{shortcut}</kbd></Dialog.Trigger>
  <Dialog.Portal>
    <Dialog.Overlay class="modal-back search-back" />
    <Dialog.Content class="search-dialog" onOpenAutoFocus={(event) => { event.preventDefault(); input?.focus(); }}>
      <Dialog.Title class="sr-only">Search the workspace</Dialog.Title>
      <Dialog.Description class="sr-only">Find challans, invoices, parties, and items.</Dialog.Description>
      <div class="search-head">
        <Search size={19} />
        <input bind:this={input} bind:value={term} onkeydown={selectKey} aria-label="Search records"
          placeholder="Search challan no., gate pass, party, invoice, or item" />
        <Dialog.Close class="btn icon" aria-label="Close search"><X size={16} /></Dialog.Close>
      </div>
      <div class="search-results" aria-busy={busy}>
        {#if error}<p class="empty" role="alert">{error}</p>
        {:else if !term.trim()}<p class="empty">Search across the books from any screen.</p>
        {:else if busy}<p class="empty" role="status">Searching…</p>
        {:else if !results.length}<p class="empty" role="status">No records match “{term.trim()}”.</p>
        {:else}
          {#each results as result, index (`${result.kind}-${result.id}`)}
            {#if index === 0 || results[index - 1].kind !== result.kind}
              <div class="search-kind">{result.kind}</div>
            {/if}
            <button type="button" class="search-result" class:current={selected === index}
              id={`desk-result-${index}`} onclick={() => choose(result)} onfocus={() => (selected = index)}>
              <strong>{result.title}</strong><span>{result.detail}</span>
            </button>
          {/each}
        {/if}
      </div>
      <div class="search-footer">↑ ↓ Navigate <span>↵ Open</span><span>Esc Close</span></div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
