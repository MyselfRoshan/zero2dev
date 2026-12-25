<script lang="ts">
  // The name on the user's domain when Zero2Dev makes it (an API token): a subdomain, and one of the domains the
  // token can manage. Without a subdomain it is the domain itself.
  import { onMount, untrack } from "svelte";
  import { api } from "../lib/api";
  import { errMessage } from "../lib/store.svelte";
  import { joinHostname, publicUrl, splitHostname, suggestedSubdomain } from "../lib/tunnel";
  import Icon from "./Icon.svelte";

  type Props = {
    /** The name the site has now, "" when it has none. */
    current: string;
    /** The site's local domain, for a first suggestion. */
    domain: string;
    /** What the two fields make; "" while the domains are not there. */
    name: string;
    disabled: boolean;
    invalid: boolean;
    onedit: () => void;
  };
  let { current, domain, name = $bindable(), disabled, invalid, onedit }: Props = $props();

  let zones = $state<string[] | null>(null);
  let zonesError = $state("");
  let sub = $state(untrack(() => (current ? "" : suggestedSubdomain(domain))));
  let zone = $state("");
  let touched = false;
  const elsewhere = $derived(!!current && !!zones && !splitHostname(current, zones));

  async function load() {
    zonesError = "";
    try {
      const list = (await api.getTunnelZones()).map((z) => z.name);
      const at = current ? splitHostname(current, list) : null;
      if (at && !touched) sub = at.sub;
      else if (current && !touched) sub = suggestedSubdomain(domain);
      zone = at?.zone ?? list[0] ?? "";
      zones = list;
    } catch (e) {
      zonesError = errMessage(e);
    }
  }
  onMount(() => void load());
  $effect(() => {
    name = zone ? joinHostname(sub, zone) : "";
  });

  function edited() {
    touched = true;
    onedit();
  }
</script>

<div class="grid2">
  <label class="field">
    <span class="label">Subdomain</span>
    <input type="text" class="mono" bind:value={sub} oninput={edited} {disabled} placeholder="shop" aria-invalid={invalid} autocomplete="off" autocapitalize="off" spellcheck="false" />
  </label>
  <div class="field">
    <label class="label" for="public-zone">Domain</label>
    <select id="public-zone" bind:value={zone} onchange={edited} disabled={disabled || !zones}>
      {#if !zones}<option value="">{zonesError ? "Not available" : "Loading..."}</option>{/if}
      {#each zones ?? [] as z (z)}<option value={z}>{z}</option>{/each}
    </select>
  </div>
</div>
{#if zonesError}
  <div class="notice bad" role="alert" data-testid="zones-error">
    <Icon name="alert" />
    <span class="grow">{zonesError}</span>
    <button class="btn sm" type="button" onclick={load}>Try again</button>
  </div>
{/if}
{#if elsewhere}
  <div class="notice warn">
    <Icon name="alert" />
    <span>This site has the name <b class="mono">{current}</b>, which is not on a domain this API token can manage. Saving replaces it.</span>
  </div>
{/if}
<span class="hint">Leave the subdomain empty to use the domain itself. {#if name}The address will be <code>{publicUrl(name)}</code>.{/if}</span>
<span class="hint" class:deep={sub.includes(".")} data-testid="depth-note">Cloudflare's free certificate covers one level, such as <code>shop.{zone || "example.com"}</code>. A deeper name, such as <code>api.shop.{zone || "example.com"}</code>, needs a paid certificate.</span>

<style>
  code {
    overflow-wrap: anywhere;
  }
  /* a name that is deeper than one level is being typed: the note is about this one */
  .deep {
    padding: 8px 12px;
    border: 1px solid var(--warn-border);
    border-radius: var(--radius-lg);
    background: var(--warn-soft);
    color: var(--text);
  }
</style>
