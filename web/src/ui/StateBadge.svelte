<script lang="ts">
  import type { ServiceState } from "../lib/types";
  // bare: only the word, where the state dot stands at the start of the row.
  let { state, bare = false }: { state: ServiceState; bare?: boolean } = $props();
</script>

<span class="badge {state}" class:bare data-state={state}>{#if !bare}<span class="dot"></span>{/if}{state}</span>
