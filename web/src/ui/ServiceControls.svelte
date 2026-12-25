<script lang="ts">
  import { isActive, restartService, startService, stopService } from "../lib/actions";
  import type { Service } from "../lib/types";
  import Icon from "./Icon.svelte";

  // compact: Restart is an icon with a place of its own, for the rows of a list.
  let { service, showRestart = false, compact = false }: { service: Service; showRestart?: boolean; compact?: boolean } = $props();
  let busy = $state(false);
  const transitional = $derived(service.state === "stopping");
  const up = $derived(isActive(service));

  async function run(fn: (s: Service) => Promise<void>) {
    busy = true;
    try {
      await fn(service);
    } finally {
      busy = false;
    }
  }
</script>

<!-- One button for Start and Stop: the keyboard focus stays on it when the state changes. -->
<button class="btn sm main" type="button" disabled={busy || transitional} onclick={() => run(up ? stopService : startService)} aria-label="{up ? 'Stop' : 'Start'} {service.name}" data-tour={up ? undefined : "start"}><Icon name={up ? "stop" : "play"} size={14} /> {up ? "Stop" : "Start"}</button>
{#if showRestart && compact}
  <!-- The place of Restart is kept while the service is stopped, so Start does not move away under the pointer. -->
  <span class="slot">
    {#if up}<button class="btn sm ghost icon" type="button" disabled={busy || transitional} onclick={() => run(restartService)} aria-label="Restart {service.name}" title="Restart"><Icon name="restart" size={14} /></button>{/if}
  </span>
{:else if showRestart && up}
  <button class="btn sm" type="button" disabled={busy || transitional} onclick={() => run(restartService)} aria-label="Restart {service.name}"><Icon name="restart" size={14} /> Restart</button>
{/if}

<style>
  .main {
    min-width: 66px;
  }
  .slot {
    display: inline-flex;
    width: 24px;
  }
</style>
