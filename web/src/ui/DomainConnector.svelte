<script lang="ts">
  // "Your domain (Cloudflare)" in Address settings: the connector, and the two ways to set it up, with an API token
  // (ApiTokenPanel.svelte) or with the token of a tunnel made by hand. Everything here acts at once, not with the
  // dialog's Save.
  import { untrack } from "svelte";
  import { removeTunnelToken, saveTunnelToken, setConnectorKeepOn, startConnector, stopConnector } from "../lib/actions";
  import { lists } from "../lib/store.svelte";
  import { connectorBadge, connectorRuns } from "../lib/tunnel";
  import type { TunnelConnector } from "../lib/types";
  import ApiTokenPanel from "./ApiTokenPanel.svelte";
  import ConfirmDialog from "./ConfirmDialog.svelte";
  import Icon from "./Icon.svelte";

  let { connector: c }: { connector: TunnelConnector } = $props();

  const installed = $derived(lists.runtimes.some((r) => r.kind === "cloudflared"));
  const badge = $derived(connectorBadge(c.state));
  let token = $state("");
  let error = $state("");
  let busy = $state(false);
  let removing = $state(false);
  // Which way is shown; someone who pasted a tunnel token is on that one.
  let way = $state<"api" | "token">(untrack(() => (c.mode !== "api" && c.hasToken ? "token" : "api")));

  async function run(action: () => Promise<void>) {
    busy = true;
    try {
      await action();
    } finally {
      busy = false;
    }
  }
  async function save() {
    if (busy || !token.trim()) return;
    await run(async () => {
      error = await saveTunnelToken(token);
      if (!error) token = "";
    });
  }
  // Enter in this field is its own button, not the Save of the form around it.
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    void save();
  }
</script>

{#if !c.hasToken && !c.hasApiToken}
  <p class="small">Give a site a fixed address such as <code>https://shop.yourdomain.com</code>. Your domain has to be on Cloudflare. The temporary addresses of <b>Share</b> cannot have a name you choose.</p>
{:else}
  <div class="row wrap" data-testid="connector-state" data-state={c.state}>
    <span role="status"><span class="badge {badge.dot}"><span class="dot" aria-hidden="true"></span>{badge.word}</span></span>
    {#if !c.hasToken}
      <span class="small muted">It starts when you give the first site its name.</span>
    {:else if connectorRuns(c.state)}
      <button class="btn sm" type="button" disabled={busy} onclick={() => run(stopConnector)} aria-label="Stop the connection to your domain"><Icon name="stop" size={14} /> Stop</button>
    {:else}
      <button class="btn sm" type="button" disabled={busy || !installed} onclick={() => run(startConnector)} aria-label="Start the connection to your domain"><Icon name="play" size={14} /> Start</button>
    {/if}
  </div>
  {#if c.error}<span class="err" data-testid="connector-error">{c.error}</span>{/if}
  {#if !installed}
    <div class="notice" data-testid="connector-need-cloudflared">
      <Icon name="info" />
      <span class="grow"><b>cloudflared</b> is not installed. It is the small program that makes the tunnel.</span>
      <a class="btn sm" href="#/runtimes?find=cloudflared">Install it</a>
    </div>
  {/if}
  <label class="check">
    <input type="checkbox" checked={c.keepOn} disabled={busy} onchange={(e) => run(() => setConnectorKeepOn(e.currentTarget.checked))} />
    <span>Start with Zero2Dev</span>
  </label>
{/if}

{#if c.mode !== "api"}
  <fieldset class="seg ways" data-testid="setup-way">
    <legend class="sr-only">How to set it up</legend>
    <label><input type="radio" name="domain-way" value="api" bind:group={way} />Automatic</label>
    <label><input type="radio" name="domain-way" value="token" bind:group={way} />Tunnel token</label>
  </fieldset>
{/if}

{#if c.mode === "api" || way === "api"}
  <ApiTokenPanel connector={c} />
{:else if !c.hasToken}
  <p class="small">You do the Cloudflare side yourself. Create a tunnel there just for Zero2Dev, then paste its token, or the whole command it shows, here.</p>
  <div class="field">
    <label>
      <span class="label">Tunnel token</span>
      <input type="password" class="mono" bind:value={token} {onkeydown} oninput={() => (error = "")} aria-invalid={!!error} autocomplete="off" spellcheck="false" data-testid="tunnel-token" />
    </label>
    {#if error}<span class="err" role="alert" data-testid="token-error">{error}</span>{/if}
  </div>
  <div><button class="btn sm" type="button" onclick={save} disabled={busy || !token.trim()}>Save token</button></div>
  <span class="hint">Applies at once. The token is kept on this PC and not shown again.</span>
{:else}
  <p class="small">A tunnel token is saved. To give a site its name, press <b>Share</b> in its row and choose <b>My domain</b>: it shows what to enter in Cloudflare.</p>
  <div class="notice warn" data-testid="connector-warnings">
    <Icon name="alert" />
    <ul class="small">
      <li>A tunnel publishes every hostname added to it in Cloudflare: best use a tunnel just for Zero2Dev.</li>
      <li>Another program running the same token, such as <code>cloudflared tunnel run --token ...</code> in a Command Prompt, gets part of your visitors: close it.</li>
    </ul>
  </div>
  <div><button class="btn sm danger" type="button" disabled={busy} onclick={() => (removing = true)}>Remove token</button></div>
{/if}

{#if removing}
  <ConfirmDialog
    title="Remove the tunnel token?"
    message="The connection to your domain stops, so your addresses on it no longer open. The sites keep their names for when you paste a token again."
    confirmLabel="Remove token"
    onconfirm={() => {
      removing = false;
      void run(removeTunnelToken);
    }}
    oncancel={() => (removing = false)}
  />
{/if}

<style>
  p {
    margin: 0;
  }
  code {
    overflow-wrap: anywhere;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    justify-self: start;
    cursor: pointer;
  }
  .ways {
    justify-self: start;
    margin: 0;
  }
  ul {
    display: grid;
    gap: 4px;
    min-width: 0;
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
