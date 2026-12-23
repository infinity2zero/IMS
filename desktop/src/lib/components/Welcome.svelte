<script lang="ts">
  import BookOpen from "@lucide/svelte/icons/book-open";
  import HardDrive from "@lucide/svelte/icons/hard-drive";
  import WifiOff from "@lucide/svelte/icons/wifi-off";

  let { existingBooks = false, replay = false, oncontinue }: {
    existingBooks?: boolean;
    replay?: boolean;
    oncontinue: () => void;
  } = $props();

  const action = $derived(replay
    ? "Back to the desk"
    : existingBooks
      ? "Review existing workshop"
      : "Set up my workshop");
  const lead = $derived(replay
    ? "Your books stay on this computer. You can return to the desk whenever you like."
    : existingBooks
      ? "Your existing books are already on this computer. Review the workshop details next. Nothing will be replaced."
      : "Works offline. Your books are stored on this computer.");
</script>

<main class="welcome">
  <section class="welcome-art" aria-hidden="true">
    <svg viewBox="0 0 520 420" role="img">
      <rect x="36" y="48" width="448" height="324" rx="28" fill="var(--surface)" stroke="var(--line)" />
      <rect x="68" y="84" width="168" height="18" rx="9" fill="var(--brand-soft)" />
      <rect x="68" y="118" width="248" height="12" rx="6" fill="var(--line)" />
      <rect x="68" y="142" width="196" height="12" rx="6" fill="var(--line)" />
      <rect x="68" y="188" width="384" height="148" rx="16" fill="var(--bg)" stroke="var(--line)" />
      <rect x="92" y="214" width="92" height="92" rx="18" fill="var(--brand)" />
      <path d="M118 236 H158" stroke="var(--brand-ink)" stroke-width="8" stroke-linecap="round" />
      <path d="M112 248 L138 292 L164 248" fill="none" stroke="var(--brand-ink)" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" />
      <rect x="208" y="222" width="168" height="14" rx="7" fill="var(--brand-soft)" />
      <rect x="208" y="250" width="212" height="10" rx="5" fill="var(--line)" />
      <rect x="208" y="272" width="176" height="10" rx="5" fill="var(--line)" />
      <rect x="208" y="294" width="128" height="10" rx="5" fill="var(--line)" />
      <circle cx="404" cy="118" r="28" fill="var(--brand-soft)" />
      <path d="M392 118 H416 M404 106 V130" stroke="var(--brand)" stroke-width="6" stroke-linecap="round" />
    </svg>
    <p>Workshop desk</p>
  </section>

  <section class="welcome-panel" aria-labelledby="welcome-title">
    <img class="welcome-mark" src="/app-icon.svg" alt="" />
    <p class="eyebrow">Vishwakarma</p>
    <h1 id="welcome-title">Welcome to Vishwakarma</h1>
    <p class="lead">{lead}</p>
    <button class="btn primary welcome-action" type="button" onclick={oncontinue}>{action}</button>
    <ul class="welcome-notes">
      <li><WifiOff size={16} /> Works offline on this computer</li>
      <li><HardDrive size={16} /> Challans, bills, and parties stay in the local books</li>
      <li><BookOpen size={16} /> Organization and invoice details can be edited later in Settings</li>
    </ul>
  </section>
</main>

<style>
  .welcome {
    flex: 1; min-height: 0; overflow: auto;
    display: grid; grid-template-columns: minmax(280px, 1.05fr) minmax(320px, 0.95fr);
    background: var(--bg);
  }
  .welcome-art {
    display: grid; place-items: center; align-content: center; gap: 18px;
    padding: 36px 28px; background: var(--brand-soft); color: var(--brand);
  }
  .welcome-art svg { width: min(460px, 100%); height: auto; }
  .welcome-art p { margin: 0; color: var(--muted); font-size: 12px; letter-spacing: 0.12em; text-transform: uppercase; }
  .welcome-panel {
    display: flex; flex-direction: column; justify-content: center;
    padding: clamp(28px, 6vw, 64px); background: var(--surface); color: var(--ink);
  }
  .welcome-mark { width: 48px; height: 48px; border-radius: 12px; margin-bottom: 18px; }
  .eyebrow {
    margin: 0 0 8px; color: var(--brand); font-size: 11px; font-weight: 600;
    letter-spacing: 0.12em; text-transform: uppercase;
  }
  h1 { margin: 0; font-size: clamp(28px, 4vw, 40px); line-height: 1.15; }
  .lead { margin: 12px 0 0; max-width: 34em; color: var(--muted); font-size: 15px; }
  .welcome-action { align-self: flex-start; margin-top: 24px; min-height: 40px; padding: 0 16px; }
  .welcome-notes { margin: 28px 0 0; padding: 0; list-style: none; display: grid; gap: 10px; color: var(--muted); }
  .welcome-notes li { display: flex; align-items: center; gap: 8px; }
  @media (max-width: 900px) {
    .welcome { grid-template-columns: 1fr; }
    .welcome-art { min-height: 220px; padding: 24px; }
    .welcome-art svg { width: min(320px, 100%); }
  }
</style>
