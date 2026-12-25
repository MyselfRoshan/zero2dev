<script lang="ts">
  // Share a site through a Cloudflare quick tunnel (docs/API.md, 0.0.7 sharing): choose the hours, read what it
  // means, start. The address appears on the site's row once cloudflared prints it. What is missing for it
  // (the site server, the site's own service) can be started right here.
  import { api } from "../lib/api";
  import { DEFAULT_SHARE_HOURS, SHARE_HOURS, hoursLabel } from "../lib/tunnel";
  import { isSiteServerService, serverLabel, siteServer } from "../lib/sites";
  import { app, errMessage, lists } from "../lib/store.svelte";
  import type { Site } from "../lib/types";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";
  import ServiceControls from "./ServiceControls.svelte";

  let { site, onclose, onstarted }: { site: Site; onclose: () => void; onstarted: () => void } = $props();

  const installed = $derived(lists.runtimes.some((r) => r.kind === "cloudflared"));
  const server = $derived(siteServer(app.settings));
  const serverName = $derived(serverLabel(server));
  const serverService = $derived(lists.services.find((s) => isSiteServerService(s, server)));
  const serverRunning = $derived(serverService?.state === "running");
  // Sharing works without the site's own service, but whoever opens the address gets an error.
  const target = $derived(site.type === "proxy" && site.serviceId ? lists.services.find((s) => s.id === site.serviceId) : undefined);

  let hours = $state<number>(DEFAULT_SHARE_HOURS);
  let busy = $state(false);
  let error = $state("");
  const ready = $derived(installed && serverRunning);

  async function start() {
    busy = true;
    error = "";
    try {
      await api.shareSite(site.id, hours);
      onstarted();
    } catch (e) {
      error = errMessage(e);
    } finally {
      busy = false;
    }
  }
</script>

<Modal title="Share {site.name}" narrow onclose={onclose}>
  <div class="dlg-body stack" data-testid="share-dialog">
    <p>Gives <b class="mono">{site.domain}</b> a public address like <code>https://quiet-river-1234.trycloudflare.com</code> for a few hours, so someone outside this PC can open it. Free, no account. The address changes every time.</p>

    <div class="notice warn" data-testid="share-warning">
      <Icon name="alert" />
      <span>Anyone who has the address can open this site, and everything it serves or passes on: pages, files, an admin area, an API. Share only what you are happy to show, and stop sharing when you are done.</span>
    </div>

    <fieldset class="field hours">
      <legend class="label">Stop sharing after</legend>
      <div class="row wrap">
        {#each SHARE_HOURS as h (h)}
          <label class="opt" class:on={hours === h}>
            <input type="radio" name="share-hours" value={h} bind:group={hours} />
            <span><b>{hoursLabel(h)}</b>{#if h === DEFAULT_SHARE_HOURS}<span class="muted small">Default</span>{/if}</span>
          </label>
        {/each}
      </div>
      <span class="hint">It also stops when you stop sharing, stop the site or delete it, and when Zero2Dev quits.</span>
    </fieldset>

    {#if !installed}
      <div class="notice" role="alert" data-testid="share-need-cloudflared">
        <Icon name="info" />
        <span class="grow"><b>cloudflared</b> is not installed. It is the small program that makes the tunnel.</span>
        <a class="btn sm" href="#/runtimes?find=cloudflared" onclick={onclose}>Install it</a>
      </div>
    {:else if !serverRunning}
      <div class="notice" role="alert" data-testid="share-need-server">
        <Icon name="info" />
        {#if serverService}
          <span class="grow">Your sites are served by <b>{serverService.name}</b>, which is not running. Start it first.</span>
          <ServiceControls service={serverService} />
        {:else}
          <span class="grow">Your sites need <b>{serverName}</b>, which is not installed yet.</span>
          <a class="btn sm" href="#/runtimes?find={serverName}" onclick={onclose}>Install {serverName}</a>
        {/if}
      </div>
    {:else if target && target.state !== "running"}
      <div class="notice" role="status" data-testid="share-need-service">
        <Icon name="info" />
        <span class="grow"><b>{target.name}</b> is not running, so the address would show an error.</span>
        <ServiceControls service={target} />
      </div>
    {/if}
    {#if error}<div class="notice bad" role="alert" data-testid="share-error"><Icon name="alert" /><span>{error}</span></div>{/if}
  </div>
  {#snippet footer()}
    <button class="btn" type="button" onclick={onclose}>Cancel</button>
    <button class="btn primary" type="button" disabled={busy || !ready} onclick={start} data-testid="share-go">{#if busy}<span class="spin" aria-hidden="true"></span> Starting...{:else}Start sharing{/if}</button>
  {/snippet}
</Modal>

<style>
  .stack {
    display: grid;
    gap: 12px;
  }
  .stack p {
    margin: 0;
  }
  .hours {
    border: 0;
    padding: 0;
    margin: 0;
  }
  .hours .row {
    align-items: stretch;
  }
  .opt {
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 8px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    cursor: pointer;
  }
  .opt.on {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .opt span {
    display: grid;
  }
</style>
