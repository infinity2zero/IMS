<script lang="ts">
  import "../app.css";
  import "@fontsource/ibm-plex-sans/400.css";
  import "@fontsource/ibm-plex-sans/500.css";
  import "@fontsource/ibm-plex-sans/600.css";
  import "@fontsource/ibm-plex-sans/700.css";
  import "@fontsource/ibm-plex-mono/500.css";
  import { page } from "$app/state";
  import { goto } from "$app/navigation";
  import DeskSearch from "$lib/components/DeskSearch.svelte";
  import Onboarding from "$lib/components/Onboarding.svelte";
  import Welcome from "$lib/components/Welcome.svelte";
  import { desk } from "$lib/desk.svelte";
  import { rupees } from "$lib/money";
  import { completeSetup, loadSettings, loadShop, loadStats } from "$lib/queries";
  import type { ShopProfile } from "$lib/types";
  import { applyTheme } from "$lib/theme";
  import BookOpen from "@lucide/svelte/icons/book-open";
  import CalendarDays from "@lucide/svelte/icons/calendar-days";
  import ClipboardList from "@lucide/svelte/icons/clipboard-list";
  import FileText from "@lucide/svelte/icons/file-text";
  import LayoutDashboard from "@lucide/svelte/icons/layout-dashboard";
  import Package from "@lucide/svelte/icons/package";
  import Plus from "@lucide/svelte/icons/plus";
  import Settings from "@lucide/svelte/icons/settings";
  import Users from "@lucide/svelte/icons/users";
  import Wallet from "@lucide/svelte/icons/wallet";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { onMount } from "svelte";

  let { children } = $props();
  let booting = $state(true);
  let shop = $state<ShopProfile | null>(null);
  let onboarded = $state(false);
  let bootError = $state("");
  const showSetup = $derived(Boolean(shop) && (desk.needsPin || !onboarded));

  async function refresh() {
    const stats = await loadStats();
    desk.pendingPaise = stats.pending_paise;
    desk.openJobs = stats.open_jobs;
    desk.challans = stats.challans;
    desk.invoices = stats.invoices;
    desk.parties = stats.parties;
    desk.items = stats.items;
    desk.hasBooks = stats.parties + stats.challans + stats.invoices > 0;
    desk.ready = true;
  }

  onMount(async () => {
    try {
      const [settings, profile] = await Promise.all([loadSettings(), loadShop()]);
      applyTheme(settings.theme);
      shop = profile;
      desk.shopName = profile.legal_name;
      onboarded = settings.onboarded === 1;
      desk.needsPin = !settings.operator_pin_hash || !settings.owner_pin_hash;
      await refresh();
    } catch (error) {
      bootError = error instanceof Error ? error.message : "The shop database did not open.";
    } finally {
      booting = false;
    }
  });

  async function finish(profile: ShopProfile, pins?: { operatorHash: string; ownerHash: string }) {
    await completeSetup(profile, pins);
    await refresh();
    desk.shopName = profile.legal_name;
    desk.needsPin = false;
    desk.showWelcome = false;
    onboarded = true;
  }

  const mac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

  function goChallan() {
    goto("/challan");
  }

  function nativeWindow() {
    const internals = (window as Window & { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: unknown } } }).__TAURI_INTERNALS__;
    return internals?.metadata?.currentWindow ? getCurrentWindow() : null;
  }

  async function onChromeMouseDown(event: MouseEvent) {
    if (event.button !== 0) return;
    if ((event.target as Element).closest("a, button, input, select, textarea, kbd")) return;
    const appWindow = nativeWindow();
    if (!appWindow) return;
    if (event.detail === 2) {
      await appWindow.toggleMaximize();
      return;
    }
    const startX = event.screenX;
    const startY = event.screenY;
    const stop = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", stop);
    };
    const move = (moveEvent: MouseEvent) => {
      if (Math.abs(moveEvent.screenX - startX) + Math.abs(moveEvent.screenY - startY) < 3) return;
      stop();
      void appWindow.startDragging();
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", stop);
  }
</script>

<svelte:head><title>{desk.shopName || "Vishwakarma"}</title></svelte:head>

<div class="shell">
  {#if mac}
    <div class="lights" role="presentation" onmousedown={onChromeMouseDown}></div>
  {/if}
  {#if booting}
    <p class="empty">Opening the shop books…</p>
  {:else if bootError}
    <p class="empty">{bootError}</p>
  {:else if desk.showWelcome && onboarded && !desk.needsPin}
    <Welcome replay existingBooks={desk.hasBooks} oncontinue={() => (desk.showWelcome = false)} />
  {:else if showSetup && shop}
    <Onboarding {shop} needsPin={desk.needsPin} pinsOnly={onboarded && desk.needsPin} existingBooks={desk.hasBooks} oncomplete={finish} />
  {:else}
    <div class="app">
      <header class="chrome" role="presentation" onmousedown={onChromeMouseDown}>
        <div class="brand-lockup">
          <div class="mark"><img src="/app-icon.svg" alt="" /></div>
          <div class="brand-text"><strong title={desk.shopName}>{desk.shopName}</strong><span>Workshop desk</span></div>
        </div>
        <div class="toolbar">
          <DeskSearch />
          <div class="spacer"></div>
          <a class="due" href="/bills?pay=PENDING">Due <strong>{rupees(desk.pendingPaise, true)}</strong></a>
          <button class="btn primary" type="button" onclick={goChallan}><Plus size={16} /> New challan</button>
        </div>
      </header>
      <div class="body">
        <aside class="rail">
          <div>
            <div class="nav-label">Desk</div>
            <a class="nav" class:on={page.url.pathname === "/"} href="/"><LayoutDashboard size={16} /> Dashboard</a>
            <a class="nav" class:on={page.url.pathname.startsWith("/challans")} href="/challans"><ClipboardList size={16} /> Challans <em>{desk.challans}</em></a>
            <a class="nav" class:on={page.url.pathname === "/challan" && !page.url.search} href="/challan"><Plus size={16} /> New challan</a>
            <a class="nav" class:on={page.url.pathname.startsWith("/ledger")} href="/ledger"><BookOpen size={16} /> Ledger</a>
          </div>
          <div>
            <div class="nav-label">Money</div>
            <a class="nav" class:on={page.url.pathname.startsWith("/bills")} href="/bills"><FileText size={16} /> Bills <em>{desk.invoices}</em></a>
            <a class="nav" class:on={page.url.pathname.startsWith("/cash")} href="/cash"><Wallet size={16} /> Cash book</a>
          </div>
          <div>
            <div class="nav-label">Shop</div>
            <a class="nav" class:on={page.url.pathname.startsWith("/parties")} href="/parties"><Users size={16} /> Parties <em>{desk.parties}</em></a>
            <a class="nav" class:on={page.url.pathname.startsWith("/items")} href="/items"><Package size={16} /> Items <em>{desk.items}</em></a>
            <a class="nav" class:on={page.url.pathname.startsWith("/attendance")} href="/attendance"><CalendarDays size={16} /> Attendance</a>
            <a class="nav" class:on={page.url.pathname.startsWith("/settings")} href="/settings"><Settings size={16} /> Settings</a>
          </div>
        </aside>
        <div class="main">
          <div class="page">
            {@render children()}
          </div>
        </div>
      </div>
    </div>
  {/if}
</div>
