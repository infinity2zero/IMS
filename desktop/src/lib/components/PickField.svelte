<script lang="ts">
  import { Combobox } from "bits-ui";
  import Check from "@lucide/svelte/icons/check";
  import ChevronDown from "@lucide/svelte/icons/chevron-down";
  import Plus from "@lucide/svelte/icons/plus";

  type Option = { value: string; label: string };
  let {
    label,
    placeholder,
    options,
    value,
    onSelect,
    onAdd,
    onUseText,
    hideLabel = false,
    disabled = false,
    busy = false,
  }: {
    label: string;
    placeholder?: string;
    options: Option[];
    value: string;
    onSelect: (value: string) => void;
    onAdd?: (name: string) => void;
    onUseText?: (name: string) => void;
    hideLabel?: boolean;
    disabled?: boolean;
    busy?: boolean;
  } = $props();

  const id = $props.id();
  const addValue = `${id}-add`;
  const textValue = `${id}-text`;
  let open = $state(false);
  let query = $state<string | null>(null);
  let anchor = $state<HTMLDivElement | null>(null);
  const selectedLabel = $derived(options.find((option) => option.value === value)?.label ?? "");
  const search = $derived(query?.trim() ?? "");
  const folded = $derived(search.toLowerCase());
  const matches = $derived(folded ? options.filter((option) => option.label.toLowerCase().includes(folded)) : options);
  const missing = $derived(!!search && !matches.some((option) => option.label.trim().toLowerCase() === folded));

  function exactMatch(name: string) {
    const foldedName = name.trim().toLowerCase();
    return options.find((option) => option.label.trim().toLowerCase() === foldedName);
  }

  export function commitTyped() {
    if (disabled || busy) return;
    const typed = (query ?? "").trim();
    const current = selectedLabel.trim();
    query = null;
    if (!typed || typed.toLowerCase() === current.toLowerCase()) return;
    const match = exactMatch(typed);
    if (match) {
      if (match.value !== value) onSelect(match.value);
      return;
    }
    if (!value && onUseText) onUseText(typed);
  }

  function choose(next: string) {
    const name = search;
    const canCreate = missing && !busy;
    query = null;
    if (next === addValue) {
      if (canCreate) onAdd?.(name);
    } else if (next === textValue) {
      if (canCreate) onUseText?.(name);
    } else if (next) {
      onSelect(next);
    }
  }
</script>

<div class="pick-field">
  <label for={id} class:visually-hidden={hideLabel}>{label}</label>
  <Combobox.Root
    type="single"
    {disabled}
    items={options}
    allowDeselect={false}
    {value}
    onValueChange={choose}
    inputValue={query ?? selectedLabel}
    bind:open
    loop
    onOpenChange={(next) => {
      if (!next) commitTyped();
    }}
  >
    <div class="anchor" bind:this={anchor}>
      <Combobox.Input
        {id}
        class="control"
        placeholder={busy ? "Adding…" : placeholder}
        autocomplete="off"
        onclick={() => (open = true)}
        oninput={(event) => {
          query = event.currentTarget.value;
          open = true;
        }}
      />
      <Combobox.Trigger type="button" class="trigger" aria-label={`Show options for ${label.toLowerCase()}`}>
        <ChevronDown size={15} aria-hidden="true" />
      </Combobox.Trigger>
    </div>
    <Combobox.Portal>
      <Combobox.Content
        class="pick-menu"
        customAnchor={anchor}
        strategy="fixed"
        side="bottom"
        align="start"
        sideOffset={4}
        collisionPadding={8}
        hideWhenDetached
      >
        <Combobox.Viewport class="pick-viewport">
          {#each matches as option (option.value)}
            <Combobox.Item {...option} class="pick-option">
              {#snippet children({ selected })}
                <span>{option.label}</span>
                {#if selected}<Check size={14} aria-hidden="true" />{/if}
              {/snippet}
            </Combobox.Item>
          {/each}
          {#if missing && onAdd}
            <Combobox.Item value={addValue} label={`Add “${search}”`} disabled={busy} class="pick-option action">
              <Plus size={14} aria-hidden="true" /> <span>Add “{search}”</span>
            </Combobox.Item>
          {/if}
          {#if missing && onUseText}
            <Combobox.Item value={textValue} label={`Use “${search}” on this challan only`} disabled={busy} class="pick-option">
              <span>Use “{search}” on this challan only</span>
            </Combobox.Item>
          {/if}
          {#if !matches.length && !(missing && (onAdd || onUseText))}
            <div class="pick-empty" role="status">{search ? "No matches." : "No options yet. Start typing to search."}</div>
          {/if}
        </Combobox.Viewport>
      </Combobox.Content>
    </Combobox.Portal>
  </Combobox.Root>
</div>

<style>
  .pick-field { display: grid; gap: 4px; min-width: 0; }
  label { color: var(--muted); font-size: 11px; }
  .visually-hidden {
    position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
    overflow: hidden; clip-path: inset(50%); white-space: nowrap;
  }
  .anchor { position: relative; min-width: 0; }
  .anchor :global(.control) {
    width: 100%; height: var(--control-height, 34px); min-width: 0; padding: 0 32px 0 10px;
    border: 1px solid var(--line); border-radius: var(--control-radius, 6px);
    background: var(--field-bg, var(--bg)); color: var(--ink);
  }
  .anchor :global(.control::placeholder) { color: var(--muted); }
  .anchor :global(.control:focus), .anchor :global(.trigger:focus-visible) { outline: 1px solid var(--brand); outline-offset: -1px; }
  .anchor :global(.trigger) {
    position: absolute; inset: 3px 4px 3px auto; width: 25px; padding: 0;
    display: grid; place-items: center; border: 0; background: transparent;
    border-radius: var(--control-radius, 6px); color: var(--muted);
  }
  .anchor :global(.trigger:hover:not(:disabled)) { color: var(--brand); }
  .anchor :global(.control:disabled), .anchor :global(.trigger:disabled) { opacity: .65; cursor: default; }
  :global([data-combobox-content].pick-menu) {
    z-index: 40; width: var(--bits-combobox-anchor-width);
    max-width: min(calc(100vw - 16px), var(--bits-combobox-content-available-width, 100vw));
    background: var(--surface); color: var(--ink); border: 1px solid var(--line);
    border-radius: var(--control-radius, 6px); box-shadow: var(--shadow);
  }
  :global(.pick-menu .pick-viewport) {
    overflow: auto; overscroll-behavior: contain;
    max-height: min(230px, calc(var(--bits-combobox-content-available-height, 230px) - 2px));
    padding: 3px;
  }
  :global(.pick-menu .pick-option) {
    display: flex; align-items: center; gap: 6px; justify-content: space-between;
    min-height: 28px; padding: 4px 7px; cursor: pointer; border-radius: 4px;
    overflow-wrap: anywhere;
  }
  :global(.pick-menu .pick-option.action) { color: var(--brand); justify-content: flex-start; }
  :global(.pick-menu .pick-option[data-highlighted]) {
    background: color-mix(in srgb, var(--brand) 14%, var(--surface));
  }
  :global(.pick-menu .pick-option[data-disabled]) { opacity: .55; cursor: default; }
  .pick-empty { color: var(--muted); padding: 5px 7px; }
</style>
