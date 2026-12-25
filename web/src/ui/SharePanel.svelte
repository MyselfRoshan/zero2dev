<script lang="ts">
  // A shared site's public address, right under the site: what the tunnel is doing, how long is left, Copy link
  // and Stop sharing. lib/tunnel.ts says which of its phases a tunnel is in.
  import { stopSharing } from "../lib/actions";
  import { clock } from "../lib/clock.svelte";
  import { toast } from "../lib/store.svelte";
  import { endsAtText, remainingText, tunnelPhase } from "../lib/tunnel";
  import type { Site, Tunnel } from "../lib/types";
  import Icon from "./Icon.svelte";
  import WebAddress from "./WebAddress.svelte";

  let { site: s, tunnel: t, onretry }: { site: Site; tunnel: Tunnel; onretry: () => void } = $props();
  const phase = $derived(tunnelPhase(t));

  async function copy() {
    try {
      await navigator.clipboard.writeText(t.url);
      toast("success", "Address copied.");
    } catch {
      toast("error", "Could not copy to the clipboard in this browser context.");
    }
  }
</script>

<div class="notice share" class:warn={phase === "slow"} class:bad={phase === "failed"} data-testid="tunnel-row" data-state={t.state} data-phase={phase}>
  {#if phase === "starting" || phase === "waiting"}<span class="spin" aria-hidden="true"></span>{:else}<Icon name={phase === "ready" ? "share" : "alert"} />{/if}
  <div class="grow text" aria-live="polite">
    {#if phase === "ready"}
      <div><b>Public address</b> <a class="mono" href={t.url} target="_blank" rel="noreferrer" data-testid="tunnel-url"><WebAddress url={t.url} /></a></div>
      <div class="small muted" data-testid="tunnel-left">Shared for another {remainingText(t.endsAt, clock.now)} (until {endsAtText(t.endsAt)}). Anyone with the address can open the site.</div>
    {:else if phase === "starting"}
      <div><b>Starting the tunnel...</b></div>
    {:else if phase === "waiting"}
      <div data-testid="tunnel-waiting"><b>Almost ready.</b> Waiting for the public address to start working, usually a few seconds...</div>
    {:else if phase === "slow"}
      <div data-testid="tunnel-slow">
        <div><b>This PC cannot open the public address yet.</b></div>
        <div class="small">Zero2Dev keeps trying and shows it here when it works. If this stays, your network may block trycloudflare.com: try another network.</div>
        <div class="small muted"><span class="mono">{t.url.replace("https://", "")}</span>: {t.problem}</div>
      </div>
    {:else}
      <div><b>Sharing failed.</b></div>
      <div class="small" data-testid="tunnel-error">{t.error}</div>
    {/if}
  </div>
  <div class="acts">
    {#if phase === "ready"}
      <button class="btn sm" type="button" onclick={copy} aria-label="Copy the public address of {s.name}"><Icon name="copy" size={14} /> Copy link</button>
    {:else if phase === "failed"}
      <button class="btn sm" type="button" onclick={onretry} aria-label="Try sharing {s.name} again"><Icon name="restart" size={14} /> Try again</button>
    {/if}
    <button class="btn sm" type="button" onclick={() => stopSharing(s)} aria-label={phase === "failed" ? `Dismiss the sharing error of ${s.name}` : `Stop sharing ${s.name}`} data-testid="stop-sharing"><Icon name={phase === "failed" ? "x" : "stop"} size={14} /> {phase === "failed" ? "Dismiss" : "Stop sharing"}</button>
  </div>
</div>

<style>
  .share {
    flex-wrap: wrap;
    align-items: center;
  }
  .share > :global(svg),
  .share > .spin {
    flex: none;
    align-self: center;
    margin-top: 0;
  }
  .text {
    min-width: 200px;
    overflow-wrap: anywhere;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
</style>
