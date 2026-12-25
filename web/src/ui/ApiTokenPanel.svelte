<script lang="ts">
  // The automatic way of "Your domain (Cloudflare)": a Cloudflare API token, with which Zero2Dev makes the tunnel,
  // the names and the DNS records itself. Removing it takes those out of Cloudflare again.
  import { removeApiToken, saveApiToken } from "../lib/actions";
  import type { TunnelConnector } from "../lib/types";
  import ConfirmDialog from "./ConfirmDialog.svelte";
  import Icon from "./Icon.svelte";

  let { connector: c }: { connector: TunnelConnector } = $props();

  let token = $state("");
  let error = $state("");
  let busy = $state<"" | "save" | "remove">("");
  let confirming = $state(false);
  /** Why the removal did not happen; `canForget` when Cloudflare is what stood in the way. */
  let stuck = $state<{ why: string; canForget: boolean } | null>(null);

  async function save() {
    if (busy || !token.trim()) return;
    busy = "save";
    error = await saveApiToken(token.trim());
    if (!error) token = "";
    busy = "";
  }
  // Enter in this field is its own button, not the Save of the form around it.
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    void save();
  }
  async function remove(forget: boolean) {
    confirming = false;
    busy = "remove";
    stuck = await removeApiToken(forget);
    busy = "";
  }
</script>

{#if c.mode === "api"}
  <p class="small" data-testid="api-saved">An API token is saved, so Zero2Dev makes the names and DNS records in Cloudflare for you. To give a site its name, press <b>Share</b> in its row and choose <b>My domain</b>.</p>
  {#if stuck}
    <div class="notice bad" role="alert" data-testid="api-remove-error">
      <Icon name="alert" />
      <div class="lines small">
        <b>The API token was not removed.</b>
        <span>{stuck.why}</span>
        {#if stuck.canForget}
          <span>Try again, or forget the token anyway. Then nothing in Cloudflare is touched: the DNS records Zero2Dev made and its tunnel, whose name starts with <code>zero2dev-</code>, stay there until you delete them. Your sites keep their names here.</span>
          <div><button class="btn sm danger" type="button" disabled={!!busy} onclick={() => remove(true)}>Forget it anyway</button></div>
        {/if}
      </div>
    </div>
  {/if}
  {#if busy === "remove"}<p class="hint" role="status"><span class="spin" aria-hidden="true"></span> Removing what Zero2Dev made in Cloudflare...</p>{/if}
  <div><button class="btn sm danger" type="button" disabled={!!busy} onclick={() => (confirming = true)}>Remove API token</button></div>
{:else}
  <p class="small">Zero2Dev does the Cloudflare side for you: the tunnel, the names and the DNS records.</p>
  <p class="small"><a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer">Make an API token in Cloudflare <Icon name="external" size={12} /></a> with these three permissions:</p>
  <ul class="perms mono small" data-testid="api-permissions">
    <li>Account &gt; Cloudflare Tunnel &gt; Edit</li>
    <li>Zone &gt; DNS &gt; Edit</li>
    <li>Zone &gt; Zone &gt; Read</li>
  </ul>
  <span class="hint">Under Zone Resources, choose only the domain you want to use: the token can then do nothing with your others.</span>
  <div class="field">
    <label>
      <span class="label">API token</span>
      <input type="password" class="mono" bind:value={token} {onkeydown} oninput={() => (error = "")} aria-invalid={!!error} autocomplete="off" spellcheck="false" data-testid="api-token" />
    </label>
    {#if error}<span class="err" role="alert" data-testid="api-token-error">{error}</span>{/if}
  </div>
  <div><button class="btn sm" type="button" onclick={save} disabled={!!busy || !token.trim()}>{#if busy === "save"}<span class="spin" aria-hidden="true"></span> Checking with Cloudflare...{:else}Save API token{/if}</button></div>
  <span class="hint">Applies at once, and changes nothing in Cloudflare yet. The token is kept on this PC and not shown again. {#if c.hasToken}Your tunnel token stays saved, and is used again if you remove the API token.{/if}</span>
{/if}

{#if confirming}
  <ConfirmDialog
    title="Remove the API token?"
    message="Zero2Dev deletes the DNS records and the tunnel it made in Cloudflare, so the sites with those names lose them. A tunnel token you pasted earlier is used again."
    confirmLabel="Remove API token"
    onconfirm={() => remove(false)}
    oncancel={() => (confirming = false)}
  />
{/if}

<style>
  p {
    margin: 0;
  }
  code {
    overflow-wrap: anywhere;
  }
  .perms {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-wrap: anywhere;
  }
  .lines {
    display: grid;
    gap: 8px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
