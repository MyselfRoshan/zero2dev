<script lang="ts">
  // A warning on the page of a service that crashed (the `service.crashed` event), shown until the
  // service is started again by hand or the warning is dismissed. The dashboard lists crashes under
  // "Needs attention" (Attention.svelte).
  import { crashHeadline } from "../lib/attention";
  import { crashes, dismissCrash, lists } from "../lib/store.svelte";
  import Icon from "./Icon.svelte";

  let { serviceId }: { serviceId: string } = $props();
  const items = $derived(Object.values(crashes).filter((c) => c.id === serviceId));
</script>

{#each items as c (c.id)}
  <div class="notice warn crash" role="alert" data-testid="crash-banner">
    <Icon name="alert" />
    <span class="grow">
      <b>{crashHeadline(c, lists.services.find((s) => s.id === c.id)?.state)}</b>{#if c.error}<span class="err-text">: {c.error}</span>{/if}
    </span>
    <button class="btn sm ghost" type="button" onclick={() => dismissCrash(c.id)} data-testid="crash-dismiss">Dismiss</button>
  </div>
{/each}

<style>
  .crash {
    align-items: center;
  }
  .err-text {
    overflow-wrap: anywhere;
  }
</style>
