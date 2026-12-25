<script lang="ts">
  // An address as text. When the line is too short for it, it breaks at a dot or before the port, not in the
  // middle of a word.
  let { url }: { url: string } = $props();
  const parts = $derived(url.split(/(?<=[./])(?=[^./])|(?=:\d)/));
</script>

{#each parts as p, i (i)}{#if i}<wbr />{/if}{p}{/each}
