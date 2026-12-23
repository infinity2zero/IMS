<script lang="ts">
  import ShopFields, { cleanShopProfile, shopProfileError } from "$lib/components/ShopFields.svelte";
  import { desk } from "$lib/desk.svelte";
  import { hashPin } from "$lib/pin";
  import { backupDatabase, clearPins, loadDocumentTypes, loadSettings, loadShop, restoreDatabase, saveDocumentType, savePins, saveShop, saveTheme } from "$lib/queries";
  import { applyTheme } from "$lib/theme";
  import type { Direction, ShopProfile, ThemeChoice } from "$lib/types";
  import { onMount, tick } from "svelte";

  type DocumentType = { id: number; name: string; direction: Direction };
  type DocumentDraft = { id?: number; name: string; direction: Direction };
  const themes = [
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
    { value: "system", label: "Match system" },
  ] as const;

  let loading = $state(true);
  let loadError = $state("");
  let profile = $state<ShopProfile | null>(null);
  let theme = $state<ThemeChoice>("system");
  let hasPins = $state(false);
  let ownerHash = $state("");
  let currentOwner = $state("");
  let nextShared = $state("");
  let nextOwner = $state("");
  let savingPins = $state(false);
  let pinError = $state("");
  let pinStatus = $state("");
  let confirmForget = $state(false);
  let documentTypes = $state<DocumentType[]>([]);
  let documentDraft = $state<DocumentDraft>({ name: "", direction: "INWARD" });
  let documentNameInput = $state<HTMLInputElement>();

  let savingShop = $state(false);
  let shopError = $state("");
  let shopStatus = $state("");
  let savingTheme = $state(false);
  let themeError = $state("");
  let savingDocument = $state(false);
  let loadingDocuments = $state(false);
  let documentError = $state("");
  let documentStatus = $state("");
  let documentsStale = $state(false);
  let backingUp = $state(false);
  let backupError = $state("");
  let backupStatus = $state("");
  let restoring = $state(false);
  let confirmRestore = $state(false);
  let restorePin = $state("");

  function message(cause: unknown, fallback: string) {
    return cause instanceof Error ? cause.message : fallback;
  }

  onMount(() => {
    void load();
  });

  async function load() {
    loading = true;
    loadError = "";
    try {
      const [settings, shop] = await Promise.all([loadSettings(), loadShop()]);
      theme = settings.theme;
      ownerHash = settings.owner_pin_hash ?? "";
      hasPins = Boolean(settings.operator_pin_hash && ownerHash);
      const restored = sessionStorage.getItem("vishwakarma-restore");
      if (restored) {
        sessionStorage.removeItem("vishwakarma-restore");
        backupStatus = `Restored from ${restored}`;
      }
      profile = { ...shop };
      void refreshDocuments();
    } catch (cause) {
      loadError = message(cause, "Settings could not be opened.");
    } finally {
      loading = false;
    }
  }

  async function updateShop(event: SubmitEvent) {
    event.preventDefault();
    if (savingShop || !profile) return;
    shopStatus = "";
    const updated = cleanShopProfile(profile);
    shopError = shopProfileError(updated);
    if (shopError) return;
    savingShop = true;
    try {
      await saveShop(updated);
      profile = updated;
      desk.shopName = updated.legal_name;
      shopStatus = "Organization details saved.";
    } catch (cause) {
      shopError = message(cause, "Organization details could not be saved.");
    } finally {
      savingShop = false;
    }
  }

  async function backUp() {
    if (backingUp || restoring) return;
    backingUp = true;
    backupError = "";
    backupStatus = "";
    try {
      const path = await backupDatabase();
      if (path) backupStatus = `Saved to ${path}`;
    } catch (cause) {
      backupError = typeof cause === "string" && cause.trim() ? cause : message(cause, "The backup could not be saved.");
    } finally {
      backingUp = false;
    }
  }

  function inDesktopShell() {
    return Boolean((window as Window & { __TAURI_INTERNALS__?: { metadata?: unknown } }).__TAURI_INTERNALS__?.metadata);
  }

  async function restoreBackup(event: SubmitEvent) {
    event.preventDefault();
    if (restoring || backingUp) return;
    backupError = "";
    backupStatus = "";
    if (!ownerHash) {
      backupError = "Set the owner PIN before restoring a backup.";
      return;
    }
    restoring = true;
    try {
      if ((await hashPin(restorePin.trim())) !== ownerHash) {
        backupError = "That owner PIN does not match.";
        return;
      }
      const path = await restoreDatabase(restorePin.trim());
      restorePin = "";
      confirmRestore = false;
      if (!path) return;
      sessionStorage.setItem("vishwakarma-restore", path);
      if (inDesktopShell()) {
        window.location.reload();
        return;
      }
      backupStatus = `Restored from ${path}`;
    } catch (cause) {
      backupError = typeof cause === "string" && cause.trim() ? cause : message(cause, "The backup could not be restored.");
    } finally {
      restoring = false;
    }
  }

  async function choose(next: ThemeChoice) {
    if (savingTheme || theme === next) return;
    const previous = theme;
    savingTheme = true;
    themeError = "";
    theme = next;
    applyTheme(next);
    try {
      await saveTheme(next);
    } catch (cause) {
      theme = previous;
      applyTheme(previous);
      themeError = message(cause, "Theme preference could not be saved.");
    } finally {
      savingTheme = false;
    }
  }

  async function refreshDocuments() {
    loadingDocuments = true;
    documentError = "";
    try {
      documentTypes = await loadDocumentTypes();
      documentsStale = false;
    } catch (cause) {
      documentsStale = true;
      documentError = message(cause, "Document types could not be loaded.");
    } finally {
      loadingDocuments = false;
    }
  }

  async function renameDocument(row: DocumentType) {
    documentError = "";
    documentStatus = "";
    documentDraft = { ...row };
    await tick();
    documentNameInput?.focus();
    documentNameInput?.select();
  }

  function cancelRename() {
    documentDraft = { name: "", direction: documentDraft.direction };
    documentError = "";
    documentStatus = "";
  }

  async function updateDocument(event: SubmitEvent) {
    event.preventDefault();
    if (savingDocument || loadingDocuments || documentsStale) return;
    documentError = "";
    documentStatus = "";
    const name = documentDraft.name.trim();
    if (!name) {
      documentError = "Enter a document type name.";
      return;
    }

    savingDocument = true;
    try {
      await saveDocumentType({ ...documentDraft, name });
      documentStatus = documentDraft.id === undefined ? "Document type added." : "Document type renamed.";
      documentDraft = { name: "", direction: documentDraft.direction };
      await refreshDocuments();
    } catch (cause) {
      documentError = message(cause, "Document type could not be saved.");
    } finally {
      savingDocument = false;
    }
  }

  async function replacePins(event: SubmitEvent) {
    event.preventDefault();
    if (savingPins || !ownerHash) return;
    pinError = "";
    pinStatus = "";
    const current = currentOwner.trim();
    const shared = nextShared.trim();
    const owner = nextOwner.trim();
    if (shared.length < 4 || owner.length < 4) {
      pinError = "Each new PIN needs at least 4 characters.";
      return;
    }
    if (shared === owner) {
      pinError = "The owner PIN must be different from the shared PIN.";
      return;
    }
    savingPins = true;
    try {
      if ((await hashPin(current)) !== ownerHash) {
        pinError = "That owner PIN does not match.";
        return;
      }
      const [sharedHash, ownerPinHash] = await Promise.all([hashPin(shared), hashPin(owner)]);
      await savePins(sharedHash, ownerPinHash);
      ownerHash = ownerPinHash;
      currentOwner = "";
      nextShared = "";
      nextOwner = "";
      confirmForget = false;
      pinStatus = "Both PINs were replaced.";
    } catch (cause) {
      pinError = message(cause, "The PINs could not be replaced.");
    } finally {
      savingPins = false;
    }
  }

  async function forgetPins() {
    if (savingPins) return;
    pinError = "";
    pinStatus = "";
    savingPins = true;
    try {
      await clearPins();
      desk.needsPin = true;
    } catch (cause) {
      pinError = message(cause, "The PINs could not be cleared.");
      savingPins = false;
    }
  }
</script>

<div class="page-head">
  <div>
    <h1>Settings</h1>
    <p class="lead">Manage organization details, challan document types, and the appearance of this desk.</p>
  </div>
</div>

{#if loading}
  <p class="empty" role="status">Opening settings…</p>
{:else if loadError}
  <p class="err" role="alert">{loadError}</p>
  <button class="btn retry" type="button" onclick={load}>Try again</button>
{:else if profile}
  <div class="settings-grid">
    <section class="panel settings-panel" aria-labelledby="organization-heading">
      <header>
        <h2 id="organization-heading">Organization</h2>
        <p class="lead">These details appear on invoice previews and printouts.</p>
      </header>
      <form onsubmit={updateShop}>
        <fieldset disabled={savingShop} aria-label="Organization details">
          <ShopFields group="organization" bind:profile />
          <h3>Invoice contact and payment details</h3>
          <p class="lead invoice-note">These fields are optional.</p>
          <ShopFields group="invoice" bind:profile />
        </fieldset>
        <div class="save-row">
          <button class="btn primary" type="submit" disabled={savingShop}>{savingShop ? "Saving…" : "Save organization"}</button>
          {#if shopError}<p class="err" role="alert">{shopError}</p>{/if}
          {#if shopStatus}<p class="status" role="status">{shopStatus}</p>{/if}
        </div>
      </form>
    </section>

    <div class="secondary">
      <section class="panel settings-panel" aria-labelledby="documents-heading">
        <header>
          <h2 id="documents-heading">Challan document types</h2>
          <p class="lead">Manage the options available when creating inward or outward challans.</p>
        </header>

        <form onsubmit={updateDocument} aria-label={documentDraft.id === undefined ? "Add document type" : "Rename document type"}>
          <fieldset class="document-editor" disabled={savingDocument || loadingDocuments || documentsStale}>
            <label>
              {documentDraft.id === undefined ? "New type name" : "Rename type"}
              <input bind:this={documentNameInput} bind:value={documentDraft.name} required />
            </label>
            <label>
              Direction
              <select bind:value={documentDraft.direction} disabled={documentDraft.id !== undefined}>
                <option value="INWARD">Inward</option>
                <option value="OUTWARD">Outward</option>
              </select>
            </label>
          </fieldset>
          <div class="save-row">
            <button class="btn primary" type="submit" disabled={savingDocument || loadingDocuments || documentsStale}>
              {savingDocument ? "Saving…" : documentDraft.id === undefined ? "Add type" : "Save name"}
            </button>
            {#if documentDraft.id !== undefined}
              <button class="btn" type="button" onclick={cancelRename} disabled={savingDocument}>Cancel</button>
            {/if}
          </div>
        </form>

        {#if documentError}<p class="err" role="alert">{documentError}</p>{/if}
        {#if documentStatus}<p class="status" role="status">{documentStatus}</p>{/if}
        {#if loadingDocuments}
          <p class="lead" role="status">Loading document types…</p>
        {:else if documentsStale}
          <button class="btn" type="button" onclick={refreshDocuments}>Reload document types</button>
        {:else if documentTypes.length === 0}
          <p class="lead">No document types yet.</p>
        {:else}
          <ul class="document-list" aria-label="Existing document types">
            {#each documentTypes as doc (doc.id)}
              <li>
                <div>
                  <strong>{doc.name}</strong>
                  <span>{doc.direction === "INWARD" ? "Inward" : "Outward"}</span>
                </div>
                <button class="btn" type="button" onclick={() => renameDocument(doc)} disabled={savingDocument} aria-label={`Rename ${doc.name} (${doc.direction.toLowerCase()})`}>Rename</button>
              </li>
            {/each}
          </ul>
        {/if}
      </section>

      <section class="panel settings-panel" aria-labelledby="backup-heading">
        <header>
          <h2 id="backup-heading">Backup</h2>
          <p class="lead">Save one copy of the books, or restore a copy. You can choose a folder, including Google Drive or OneDrive.</p>
        </header>
        <div class="save-row">
          <button class="btn" type="button" disabled={backingUp || restoring} onclick={backUp}>{backingUp ? "Saving…" : "Back up now"}</button>
          <button class="btn" type="button" disabled={backingUp || restoring} onclick={() => { confirmRestore = true; backupError = ""; backupStatus = ""; }}>Restore from backup</button>
        </div>
        {#if confirmRestore}
          <form onsubmit={restoreBackup}>
            <p class="lead">This replaces the current books with the backup. A safety copy of the current books is kept on this machine first.</p>
            <fieldset class="pin-fields" disabled={restoring}>
              <label>
                Owner PIN to restore
                <input type="password" bind:value={restorePin} autocomplete="current-password" required />
              </label>
            </fieldset>
            <div class="save-row">
              <button class="btn primary" type="submit" disabled={restoring}>{restoring ? "Restoring…" : "Restore"}</button>
              <button class="btn" type="button" disabled={restoring} onclick={() => { confirmRestore = false; restorePin = ""; }}>Cancel</button>
            </div>
          </form>
        {/if}
        {#if backupError}<p class="err" role="alert">{backupError}</p>{/if}
        {#if backupStatus}<p class="lead" role="status">{backupStatus}</p>{/if}
      </section>

      <section class="panel settings-panel" aria-labelledby="welcome-heading">
        <header>
          <h2 id="welcome-heading">Welcome screen</h2>
          <p class="lead">Open the launch welcome screen again. Your books and PINs stay as they are.</p>
        </header>
        <div class="save-row">
          <button class="btn" type="button" onclick={() => (desk.showWelcome = true)}>Show welcome screen</button>
        </div>
      </section>

      <section class="panel settings-panel" aria-labelledby="appearance-heading">
        <header>
          <h2 id="appearance-heading">Appearance</h2>
          <p class="lead">Your theme preference is saved on this machine.</p>
        </header>
        <div class="theme-options" role="group" aria-label="Theme">
          {#each themes as choice (choice.value)}
            <button class="btn" class:primary={theme === choice.value} type="button"
              aria-pressed={theme === choice.value} disabled={savingTheme} onclick={() => choose(choice.value)}>
              {choice.label}
            </button>
          {/each}
        </div>
        {#if themeError}<p class="err" role="alert">{themeError}</p>{/if}
      </section>

      <section class="panel settings-panel" aria-labelledby="access-heading">
        <header>
          <h2 id="access-heading">Desk access</h2>
          <p class="lead">{hasPins ? "The owner PIN can replace both PINs. The books stay as they are." : "PINs are not set yet."}</p>
        </header>
        {#if hasPins}
          <form onsubmit={replacePins}>
            <fieldset class="pin-fields" disabled={savingPins}>
              <label>
                Current owner PIN
                <input type="password" bind:value={currentOwner} autocomplete="current-password" required />
              </label>
              <label>
                New shared PIN
                <input type="password" bind:value={nextShared} autocomplete="new-password" minlength="4" required />
              </label>
              <label>
                New owner PIN
                <input type="password" bind:value={nextOwner} autocomplete="new-password" minlength="4" required />
              </label>
            </fieldset>
            <div class="save-row">
              <button class="btn primary" type="submit" disabled={savingPins}>{savingPins ? "Saving…" : "Replace PINs"}</button>
            </div>
          </form>
          {#if pinError}<p class="err" role="alert">{pinError}</p>{/if}
          {#if pinStatus}<p class="status" role="status">{pinStatus}</p>{/if}
          {#if confirmForget}
            <p class="lead">This removes both PINs and asks you to choose new ones. Challans, bills, and parties stay.</p>
            <div class="save-row">
              <button class="btn" type="button" onclick={forgetPins} disabled={savingPins}>Clear PINs</button>
              <button class="btn" type="button" onclick={() => (confirmForget = false)} disabled={savingPins}>Cancel</button>
            </div>
          {:else}
            <button class="btn" type="button" onclick={() => (confirmForget = true)}>I forgot the owner PIN</button>
          {/if}
        {/if}
      </section>
    </div>
  </div>
{/if}

<style>
  .settings-grid {
    display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(280px, 1fr);
    align-items: start; gap: 12px; max-width: 1120px;
  }
  .secondary { display: grid; min-width: 0; gap: 12px; }
  .settings-panel { display: grid; gap: 14px; padding: 14px; }
  h3 { font-size: 13px; margin: 18px 0 0; }
  .invoice-note { margin: 3px 0 10px; }
  fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
  .save-row, .theme-options { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .save-row, .retry { margin-top: 12px; }
  .status { color: var(--ok); margin: 0; }
  button:disabled { opacity: 0.6; cursor: default; }
  .document-editor { display: grid; grid-template-columns: minmax(0, 1fr) minmax(92px, auto); gap: 8px; }
  .document-editor label { display: grid; min-width: 0; gap: 4px; color: var(--muted); font-size: 12px; }
  .document-editor :is(input, select) {
    min-width: 0; width: 100%; height: var(--control-height); padding: 0 10px; font-size: 13px;
    background: var(--field-bg); color: var(--ink); border: 1px solid var(--field-line); border-radius: var(--control-radius);
  }
  .document-editor :is(input, select):focus-visible, button:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
  .pin-fields { display: grid; gap: 8px; }
  .pin-fields label { display: grid; gap: 4px; color: var(--muted); font-size: 12px; }
  .pin-fields input {
    width: 100%; height: var(--control-height); padding: 0 10px; font-size: 13px;
    background: var(--field-bg); color: var(--ink); border: 1px solid var(--field-line); border-radius: var(--control-radius);
  }
  .document-list { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--line); }
  .document-list li {
    display: flex; justify-content: space-between; align-items: center; gap: 8px;
    border-bottom: 1px solid var(--line); padding: 6px 0; overflow-wrap: anywhere;
  }
  .document-list li:last-child { border-bottom: 0; padding-bottom: 0; }
  .document-list span { display: block; color: var(--muted); font-size: 11px; }
  @media (max-width: 920px) { .settings-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
