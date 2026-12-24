<script lang="ts">
  // Share a site through a Cloudflare quick tunnel (docs/API.md, 0.0.7 sharing): choose the hours, read what it
  // means, start. The address appears on the site's row once cloudflared prints it.
  import { api } from "../lib/api";
  import { DEFAULT_SHARE_HOURS, SHARE_HOURS, hoursLabel } from "../lib/tunnel";
  import { errMessage } from "../lib/store.svelte";
  import type { Site } from "../lib/types";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";

  type Props = {
    site: Site;
    /** A cloudflared runtime is installed. */
    installed: boolean;
    /** The site server (Caddy or nginx) is running. */
    serverRunning: boolean;
    onclose: () => void;
    onstarted: () => void;
  };
  let { site, installed, serverRunning, onclose, onstarted }: Props = $props();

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
      <span class="hint">It also stops when you stop sharing, switch the site off or delete it, and when Zero2Dev quits.</span>
    </fieldset>

    {#if !installed}
      <div class="notice" role="alert" data-testid="share-need-cloudflared">
        <Icon name="info" />
        <span class="grow"><b>cloudflared</b> is not installed. It is the small program that makes the tunnel.</span>
        <a class="btn sm" href="#/runtimes" onclick={onclose}>Install it</a>
      </div>
    {:else if !serverRunning}
      <div class="notice" role="alert" data-testid="share-need-server">
        <Icon name="info" />
        <span class="grow">The site server is not running, so the address would show an error. Start it first.</span>
        <a class="btn sm" href="#/services" onclick={onclose}>Open Services</a>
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
