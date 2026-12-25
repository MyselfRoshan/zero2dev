<script lang="ts">
  import type { Snippet } from "svelte";
  // The page's title is in the top bar; this is the line below it, with the page's buttons.
  let { sub, children }: { sub?: string; children?: Snippet } = $props();
</script>

<div class="page-head">
  <div class="grow">
    {#if sub}<p class="lede">{sub}</p>{/if}
  </div>
  {#if children}<div class="row wrap">{@render children()}</div>{/if}
</div>

<style>
  .page-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 8px 16px;
    margin-bottom: 16px;
  }
  .page-head .grow {
    flex: 1 1 260px;
    min-width: 0;
  }
  .lede {
    color: var(--muted);
    font-size: 14px;
  }
</style>
