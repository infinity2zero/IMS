<script module lang="ts">
  import type { ShopProfile } from "$lib/types";

  const gstStates = [
    ["01", "Jammu and Kashmir"], ["02", "Himachal Pradesh"], ["03", "Punjab"],
    ["04", "Chandigarh"], ["05", "Uttarakhand"], ["06", "Haryana"], ["07", "Delhi"],
    ["08", "Rajasthan"], ["09", "Uttar Pradesh"], ["10", "Bihar"], ["11", "Sikkim"],
    ["12", "Arunachal Pradesh"], ["13", "Nagaland"], ["14", "Manipur"], ["15", "Mizoram"],
    ["16", "Tripura"], ["17", "Meghalaya"], ["18", "Assam"], ["19", "West Bengal"],
    ["20", "Jharkhand"], ["21", "Odisha"], ["22", "Chhattisgarh"], ["23", "Madhya Pradesh"],
    ["24", "Gujarat"], ["25", "Daman and Diu (legacy)"],
    ["26", "Dadra and Nagar Haveli and Daman and Diu"], ["27", "Maharashtra"],
    ["28", "Andhra Pradesh (legacy)"], ["29", "Karnataka"], ["30", "Goa"],
    ["31", "Lakshadweep"], ["32", "Kerala"], ["33", "Tamil Nadu"], ["34", "Puducherry"],
    ["35", "Andaman and Nicobar Islands"], ["36", "Telangana"], ["37", "Andhra Pradesh"],
    ["38", "Ladakh"], ["97", "Other territory"],
  ] as const;

  export function cleanShopProfile(profile: ShopProfile): ShopProfile {
    return {
      ...profile,
      legal_name: profile.legal_name.trim(),
      gstin: (profile.gstin ?? "").trim().toUpperCase(),
      gst_state: (profile.gst_state ?? "").trim(),
      tagline: (profile.tagline ?? "").trim(),
      address: (profile.address ?? "").trim(),
      msme: (profile.msme ?? "").trim(),
      phone: (profile.phone ?? "").trim(),
      email: (profile.email ?? "").trim(),
      website: (profile.website ?? "").trim(),
      bank_name: (profile.bank_name ?? "").trim(),
      account_no: (profile.account_no ?? "").trim(),
      ifsc: (profile.ifsc ?? "").trim().toUpperCase(),
      upi_id: (profile.upi_id ?? "").trim(),
    };
  }

  export function shopProfileError(profile: ShopProfile): string {
    if (!profile.legal_name) return "Enter an organization name.";
    if (!/^\d{2}$/.test(profile.gst_state)) return "Choose a GST state or territory.";
    if (profile.gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]{3}$/.test(profile.gstin)) {
      return "Enter a valid 15-character GSTIN.";
    }
    if (profile.gstin && profile.gstin.slice(0, 2) !== profile.gst_state) {
      return "The GST state must match the first two digits of the GSTIN.";
    }
    if (!Number.isInteger(profile.default_gst_rate_bp) || profile.default_gst_rate_bp < 0 ||
      profile.default_gst_rate_bp > 10000) return "Enter a GST rate between 0 and 100%.";
    return "";
  }
</script>

<script lang="ts">
  import { untrack } from "svelte";

  let { profile = $bindable(), group }: { profile: ShopProfile; group: "organization" | "invoice" } = $props();
  let gstRate = $state(untrack(() => (
    Number.isFinite(profile.default_gst_rate_bp) ? profile.default_gst_rate_bp / 100 : undefined
  )));

  function updateGstin(event: Event & { currentTarget: HTMLInputElement }) {
    const gstin = event.currentTarget.value.toUpperCase();
    profile.gstin = gstin;
    const prefix = gstin.slice(0, 2);
    if (gstStates.some(([code]) => code === prefix)) profile.gst_state = prefix;
  }

  function updateRate(event: Event & { currentTarget: HTMLInputElement }) {
    profile.default_gst_rate_bp = Math.round(event.currentTarget.valueAsNumber * 100);
  }
</script>

<div class="shop-fields">
  {#if group === "organization"}
    <label class="field full">
      Organization name
      <input bind:value={profile.legal_name} autocomplete="organization" required />
    </label>
    <label class="field full">
      Tagline <span class="optional">(optional)</span>
      <input bind:value={profile.tagline} />
    </label>
    <label class="field full">
      Billing address
      <textarea bind:value={profile.address} autocomplete="street-address" rows="2"></textarea>
    </label>
    <label class="field">
      GSTIN <span class="optional">(if registered)</span>
      <input value={profile.gstin ?? ""} oninput={updateGstin} autocapitalize="characters" spellcheck="false"
        maxlength="15" title="Enter your 15-character GSTIN" />
    </label>
    <label class="field">
      GST state or territory
      <select bind:value={profile.gst_state} required>
        <option value="">Select a state or territory</option>
        {#if profile.gst_state && !gstStates.some(([code]) => code === profile.gst_state)}
          <option value={profile.gst_state}>{profile.gst_state} · Current code</option>
        {/if}
        {#each gstStates as [code, name] (code)}
          <option value={code}>{code} · {name}</option>
        {/each}
      </select>
    </label>
    <label class="field">
      Default GST rate (%)
      <input type="number" min="0" max="100" step="0.01" required bind:value={gstRate} oninput={updateRate} />
    </label>
    <p class="field-note">The state determines whether Auto uses CGST + SGST or IGST. The default rate does not change the rate or amounts already recorded on bills.</p>
  {:else}
    <label class="field">
      MSME / Udyam number
      <input bind:value={profile.msme} />
    </label>
    <label class="field">
      Phone
      <input type="tel" bind:value={profile.phone} autocomplete="tel" />
    </label>
    <label class="field">
      Email
      <input inputmode="email" bind:value={profile.email} autocomplete="email" />
    </label>
    <label class="field">
      Website
      <input inputmode="url" bind:value={profile.website} autocomplete="url" />
    </label>
    <label class="field full">
      Bank and branch
      <input bind:value={profile.bank_name} />
    </label>
    <label class="field">
      Account number
      <input bind:value={profile.account_no} inputmode="numeric" spellcheck="false" />
    </label>
    <label class="field">
      IFSC
      <input bind:value={profile.ifsc} autocapitalize="characters" spellcheck="false" />
    </label>
    <label class="field full">
      UPI ID
      <input bind:value={profile.upi_id} spellcheck="false" />
    </label>
  {/if}
</div>

<style>
  .shop-fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
    gap: 12px;
  }
  .full { grid-column: 1 / -1; }
  .field { min-width: 0; display: block; color: var(--muted); font-size: 12px; }
  .field :is(input, select, textarea) {
    display: block; width: 100%; margin-top: 4px; background: var(--field-bg); color: var(--ink);
    border: 1px solid var(--field-line); border-radius: var(--control-radius); padding: 0 10px;
    height: var(--control-height); font-size: 13px;
  }
  .field textarea { height: auto; min-height: 58px; padding: 7px 10px; resize: vertical; }
  .field :is(input, select, textarea):focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
  .optional { font-weight: 400; }
  .field-note { align-self: center; margin: 0; color: var(--muted); font-size: 12px; }
</style>
