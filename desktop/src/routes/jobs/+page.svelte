<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount } from "svelte";

  onMount(() => {
    const tab = page.url.searchParams.get("tab");
    const status = tab === "partial" ? "PARTIAL" : tab === "bill" ? "BILL" : tab === "open" ? "OPEN" : "";
    const params = new URLSearchParams();
    if (tab) params.set("dir", "INWARD");
    if (status) params.set("status", status);
    const query = params.toString();
    goto(query ? `/challans?${query}` : "/challans", { replaceState: true });
  });
</script>
