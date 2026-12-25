<script lang="ts">
  // "Needs attention" at the top of the dashboard: what broke or cannot work, each with its fix.
  // Not shown when there is nothing to do.
  import { startService } from "../lib/actions";
  import { attention, type AttentionItem } from "../lib/attention";
  import { app, crashes, dismissCrash, dismissed, lists } from "../lib/store.svelte";
  import Icon from "./Icon.svelte";

  const ready = $derived(app.loaded.services && app.loaded.sites && app.loaded.runtimes);
  const items = $derived(ready ? attention({ ...lists, hosts: app.hosts }, app.settings, crashes, dismissed) : []);

  let busy = $state<string | null>(null);
  async function start(it: AttentionItem) {
    const s = lists.services.find((x) => x.id === it.start?.serviceId);
    if (!s) return;
    busy = it.id;
    await startService(s);
    busy = null;
  }
</script>

{#if items.length}
  <section class="card att" aria-labelledby="att-h" data-testid="attention">
    <h2 id="att-h">Needs attention</h2>
    <ul>
      {#each items as it (it.id)}
        <li class={it.level} role="alert" data-testid={it.crash ? "crash-banner" : "attention-item"} data-attention={it.id}>
          <Icon name="alert" />
          <span class="grow tx"><b>{it.title}</b>{#if it.text}<span class="muted">{it.text}</span>{/if}</span>
          <span class="row wrap acts">
            {#if it.serviceId}<a class="btn sm" href="#/logs?service={encodeURIComponent(it.serviceId)}" data-testid={it.crash ? "crash-logs" : undefined}>See logs</a>{/if}
            {#if it.start}<button class="btn sm" type="button" disabled={busy !== null} onclick={() => start(it)}><Icon name="play" size={14} /> {it.start.label}</button>{/if}
            {#if it.link}<a class="btn sm" href={it.link.href}>{it.link.label}</a>{/if}
            {#if it.serviceId}<button class="btn sm ghost icon" type="button" onclick={() => dismissCrash(it.serviceId!)} aria-label="Dismiss" title="Dismiss" data-testid={it.crash ? "crash-dismiss" : undefined}><Icon name="x" size={14} /></button>{/if}
          </span>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .att {
    border-color: var(--bad-border);
  }
  .att:not(:has(.bad)) {
    border-color: var(--warn-border);
  }
  h2 {
    padding: 12px 16px 4px;
  }
  ul {
    margin: 0;
    padding: 0 0 4px;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px 8px 16px;
  }
  li > :global(svg) {
    flex: none;
    color: var(--warn-fill);
  }
  li.bad > :global(svg) {
    color: var(--bad-fill);
  }
  .tx {
    display: flex;
    flex-wrap: wrap;
    gap: 0 8px;
    overflow-wrap: anywhere;
  }
  .acts {
    flex: none;
    gap: 4px;
  }
  @media (max-width: 700px) {
    li {
      flex-wrap: wrap;
      align-items: flex-start;
    }
    li > :global(svg) {
      margin-top: 3px;
    }
    .tx {
      flex: 1 1 calc(100% - 28px);
    }
    .acts {
      padding-left: 28px;
    }
  }
</style>
