<script lang="ts">
  import { tick, untrack } from "svelte";
  import ShopFields, { cleanShopProfile, shopProfileError } from "./ShopFields.svelte";
  import Welcome from "./Welcome.svelte";
  import { hashPin } from "$lib/pin";
  import type { ShopProfile } from "$lib/types";

  type Pins = { operatorHash: string; ownerHash: string };
  let { shop, needsPin, pinsOnly = false, existingBooks = false, oncomplete }: {
    shop: ShopProfile;
    needsPin: boolean;
    pinsOnly?: boolean;
    existingBooks?: boolean;
    oncomplete: (profile: ShopProfile, pins?: Pins) => Promise<void>;
  } = $props();

  const steps = $derived(pinsOnly
    ? ["Desk PINs"]
    : needsPin
      ? ["Organization", "Invoice details", "Desk PINs"]
      : ["Organization", "Invoice details"]);
  const descriptions = [
    "Review your organization name and GST settings. We’ve filled in any details already on file.",
    "Review the contact and payment information printed on your invoices. Leave out fields you don’t use.",
    "Use one shared PIN for the desk and keep a different owner PIN for restricted actions.",
  ];

  let draft = $state(untrack(() => ({ ...shop })));
  let started = $state(untrack(() => pinsOnly));
  let step = $state(0);
  const pinStep = $derived(steps[step] === "Desk PINs");
  let sharedPin = $state("");
  let ownerPin = $state("");
  let error = $state("");
  let saving = $state(false);
  let heading = $state<HTMLHeadingElement>();

  async function goTo(next: number) {
    error = "";
    step = next;
    await tick();
    heading?.focus();
  }

  async function advance(event: SubmitEvent) {
    event.preventDefault();
    if (saving) return;
    error = "";
    if (step === 0 && !pinStep) {
      error = shopProfileError(cleanShopProfile(draft));
      if (error) return;
    }

    if (step < steps.length - 1) {
      await goTo(step + 1);
      return;
    }

    const shared = sharedPin.trim();
    const owner = ownerPin.trim();
    if (pinStep && (shared.length < 4 || owner.length < 4)) {
      error = "Each PIN needs at least 4 characters.";
      return;
    }
    if (pinStep && shared === owner) {
      error = "The owner PIN must be different from the shared PIN.";
      return;
    }

    saving = true;
    try {
      const pins = pinStep ? await Promise.all([hashPin(shared), hashPin(owner)]) : undefined;
      await oncomplete(cleanShopProfile(draft), pins && { operatorHash: pins[0], ownerHash: pins[1] });
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Setup could not be saved. Try again.";
    } finally {
      saving = false;
    }
  }
</script>

{#if !started}
  <Welcome {existingBooks} oncontinue={() => (started = true)} />
{:else}
<main class="setup">
  <section class="setup-card" aria-labelledby="setup-title">
    <header>
      <p class="eyebrow">{pinsOnly ? "Desk access" : "First-time setup"}</p>
      <h1 id="setup-title">{pinsOnly ? "Choose new PINs" : "Set up your desk"}</h1>
      <p class="lead">{pinsOnly ? "The shop books stay as they are." : "You can edit your organization and invoice details later in Settings."}</p>
    </header>
    <ol class="steps" aria-label="Setup progress">
      {#each steps as label, index (label)}
        <li aria-current={index === step ? "step" : undefined} class:done={index < step}>
          <span>{index + 1}</span> {label}
        </li>
      {/each}
    </ol>
    <form onsubmit={advance}>
      <h2 tabindex="-1" bind:this={heading}>{steps[step]}</h2>
      <p class="description">{pinsOnly ? "Choose a new shared PIN and a different owner PIN." : descriptions[step]}</p>
      <fieldset disabled={saving} aria-label={steps[step]}>
        {#if pinStep}
          <div class="pins">
            <label>
              Shared PIN
              <input type="password" bind:value={sharedPin} autocomplete="new-password" minlength="4" required />
            </label>
            <label>
              Owner PIN
              <input type="password" bind:value={ownerPin} autocomplete="new-password" minlength="4" required />
            </label>
          </div>
        {:else if step === 0}
          <ShopFields group="organization" bind:profile={draft} />
        {:else if step === 1}
          <ShopFields group="invoice" bind:profile={draft} />
        {/if}
      </fieldset>
      {#if error}<p class="err" role="alert">{error}</p>{/if}
      <footer>
        {#if step > 0}
          <button class="btn" type="button" disabled={saving} onclick={() => goTo(step - 1)}>Back</button>
        {/if}
        <button class="btn primary" type="submit" disabled={saving}>
          {saving ? "Saving…" : step === steps.length - 1 ? "Open the books" : "Continue"}
        </button>
      </footer>
    </form>
  </section>
</main>
{/if}

<style>
  .setup { flex: 1; min-height: 0; overflow: auto; display: grid; place-items: center; padding: 28px 20px; }
  .setup-card {
    width: min(660px, 100%); background: var(--surface); color: var(--ink);
    border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow);
    padding: clamp(16px, 4vw, 28px); display: grid; gap: 18px;
  }
  .eyebrow {
    margin: 0 0 5px; color: var(--brand); font-size: 11px; font-weight: 600;
    letter-spacing: 0.1em; text-transform: uppercase;
  }
  .steps {
    display: flex; flex-wrap: wrap; gap: 8px 18px; padding: 0 0 14px; margin: 0;
    list-style: none; border-bottom: 1px solid var(--line);
  }
  .steps li { display: flex; align-items: center; gap: 6px; color: var(--muted); font-weight: 500; }
  .steps span {
    display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%;
    background: var(--bg); border: 1px solid var(--line); font-size: 11px;
  }
  .steps li.done, .steps li[aria-current] { color: var(--ink); }
  .steps li[aria-current] span { background: var(--brand); color: var(--brand-ink); border-color: var(--brand); }
  h2 { font-size: 17px; }
  .description { color: var(--muted); margin: 4px 0 16px; }
  fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
  .pins { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); gap: 12px; }
  .pins label { display: grid; gap: 4px; color: var(--muted); font-size: 12px; }
  .pins input {
    min-width: 0; width: 100%; height: var(--control-height); padding: 0 10px; font-size: 13px;
    background: var(--field-bg); color: var(--ink); border: 1px solid var(--field-line); border-radius: var(--control-radius);
  }
  .pins input:focus-visible, button:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
  .err { margin-top: 12px; }
  footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
  button:disabled { opacity: 0.6; cursor: default; }
</style>
