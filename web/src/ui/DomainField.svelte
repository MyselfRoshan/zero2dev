<script lang="ts">
  // A site's address in two parts, the name and the ending, with the address it will open at and what the ending
  // needs (lib/sites.ts). Used by the site form and the New project form.
  import { api } from "../lib/api";
  import { app, hostsSignal } from "../lib/store.svelte";
  import { endingChoices, endingNotes, joinDomain, siteUrl, typedAddress } from "../lib/sites";
  import type { HostsStatus } from "../lib/types";
  import Icon from "./Icon.svelte";

  type Props = {
    /** The part before the ending ("my-shop", "api.shop"). */
    host: string;
    /** The ending without its dot; undefined means the default one. */
    ending: string | undefined;
    /** The ending new sites get (Settings). */
    def: string;
    /** Domains of the sites there are, so their endings are offered too. */
    domains?: string[];
    https?: boolean;
    error?: string;
    /** Offer a link to the address settings (not inside a dialog, which it would close). */
    settingsLink?: boolean;
    /** The user typed the name part. */
    onedit?: () => void;
  };
  let { host = $bindable(), ending = $bindable(), def, domains = [], https = false, error = "", settingsLink = false, onedit }: Props = $props();

  const id = `dom-${Math.random().toString(36).slice(2, 8)}`;
  const OTHER = "__other";
  let picked = $state(false); // "Other..." was chosen: the text box stays, whatever is typed in it
  const choices = $derived(endingChoices(def, domains));
  const value = $derived(ending ?? def);
  const other = $derived(picked || !choices.includes(value));
  let raw = $state<string | null>(null);
  let inputEnding = $state<string | undefined>(undefined);
  const domain = $derived(joinDomain(host, value));

  let hosts = $state<HostsStatus | null>(null);
  $effect(() => {
    void hostsSignal.n;
    api.getHosts().then((h) => (hosts = h), () => (hosts = null));
  });
  const hostsOn = $derived(!!hosts?.enabled);
  const notes = $derived(value ? endingNotes(domain || joinDomain("my-shop", value), https, hostsOn) : []);
  const url = $derived(host && value ? siteUrl(domain, https, app.settings?.proxyHttpPort ?? 8080, app.settings?.proxyHttpsPort ?? 8443) : "");

  // Keep the input text while typing, but give the form normalized parts even before blur.
  function typeHost(text: string) {
    if (raw === null) inputEnding = ending;
    raw = text;
    const typed = typedAddress(text, inputEnding ?? def, choices);
    if (typed.ending !== value) picked = false;
    ending = typed.ending === (inputEnding ?? def) ? inputEnding : typed.ending;
    host = typed.host;
    onedit?.();
  }

  function choose(v: string) {
    picked = v === OTHER;
    ending = v === OTHER ? "" : v;
  }
</script>

<div class="field" data-field="domain">
  <label class="label" for={id}>Address</label>
  <div class="dom-row">
    <input {id} type="text" class="mono" value={raw ?? host} oninput={(e) => typeHost(e.currentTarget.value)} onblur={() => (raw = null)} aria-invalid={!!error} aria-describedby="{id}-h" placeholder="my-shop" spellcheck="false" autocapitalize="off" />
    <select class="mono" aria-label="Address ending" value={other ? OTHER : value} onchange={(e) => choose(e.currentTarget.value)}>
      {#each choices as c (c)}<option value={c}>.{c}</option>{/each}
      <option value={OTHER}>Other...</option>
    </select>
  </div>
  {#if other}
    <input type="text" class="mono" aria-label="Other ending" value={value} oninput={(e) => { picked = true; ending = e.currentTarget.value.trim().replace(/^\./, ""); }} placeholder="Ending, for example lan" spellcheck="false" autocapitalize="off" />
  {/if}
  {#if error}
    <span class="err" id="{id}-h">{error}</span>
  {:else}
    <span class="hint" id="{id}-h" data-testid="domain-url">{#if url}Opens at <span class="mono">{url}</span>{:else}The address you type in the browser.{/if}</span>
  {/if}
  <ul class="notes" data-testid="domain-notes">
    {#each notes as n (n.text)}
      <li class={n.tone}>
        <Icon name={n.tone === "ok" ? "circleCheck" : n.tone === "warn" ? "alert" : "info"} size={12} />
        <span>{n.text}{#if n.offerHosts}{#if settingsLink}{" "}<a href="#/sites?addresses">Turn it on in Address settings</a>.{:else}{" "}Turn it on under Address settings on the Sites page.{/if}{/if}</span>
      </li>
    {/each}
  </ul>
</div>

<style>
  .dom-row {
    display: flex;
    gap: 8px;
  }
  .dom-row input {
    flex: 1 1 160px;
    min-width: 0;
  }
  .dom-row select {
    flex: 0 1 auto;
    width: auto;
    max-width: 50%;
  }
  .hint {
    overflow-wrap: anywhere;
  }
  .notes {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 2px;
    font-size: 12px;
    line-height: 20px;
  }
  .notes li {
    display: flex;
    gap: 6px;
    color: var(--muted);
  }
  .notes li.warn {
    color: var(--warn);
  }
  .notes li.ok {
    color: var(--ok);
  }
  .notes li > :global(svg) {
    flex: none;
    margin-top: 4px;
  }
</style>
