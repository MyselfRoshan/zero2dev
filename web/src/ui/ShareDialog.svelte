<script lang="ts">
  // Give a site a public address, in one of two ways. A temporary one through a Cloudflare quick tunnel (docs/API.md,
  // 0.0.7 sharing): choose the hours, read what it means, start; the address appears on the site's row once
  // cloudflared prints it. Or a fixed one on the user's own domain: with an API token a subdomain and a domain here are
  // all of it; with a tunnel token the same name is entered in Cloudflare too.
  // What is missing for either (the site server, the site's own service) can be started right here.
  import { untrack } from "svelte"
  import { setSitePublic, startConnector } from "../lib/actions"
  import { api } from "../lib/api"
  import { isSiteServerService, serverLabel, siteServer } from "../lib/sites"
  import { app, errMessage, lists } from "../lib/store.svelte"
  import { DEFAULT_SHARE_HOURS, SHARE_HOURS, connectorBadge, connectorRuns, hostAndPort, hoursLabel, publicUrl } from "../lib/tunnel"
  import type { Site } from "../lib/types"
  import CopyButton from "./CopyButton.svelte"
  import DomainNameFields from "./DomainNameFields.svelte"
  import Icon from "./Icon.svelte"
  import Modal from "./Modal.svelte"
  import ServiceControls from "./ServiceControls.svelte"

  type Props = {
    site: Site;
    /** false: a temporary address is not possible now, so only the name on the user's domain is shown. */
    temporary: boolean;
    onclose: () => void;
    onstarted: () => void;
    /** Open Address settings where the tunnel token goes. */
    onsetup: () => void;
  };
  let { site, temporary, onclose, onstarted, onsetup }: Props = $props();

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

  // ---- my domain: a site that has its name already opens here ----
  const connector = $derived(app.connector);
  let mode = $state<"temporary" | "domain">(untrack(() => (site.publicHostname ? "domain" : "temporary")));
  const own = $derived(!!connector && (mode === "domain" || !temporary));
  let hostname = $state(untrack(() => site.publicHostname ?? ""));
  /** With an API token Zero2Dev makes the name, from a subdomain and a domain. */
  const auto = $derived(connector?.mode === "api");
  let autoName = $state("");
  const setUp = $derived(!!connector && (auto || connector.hasToken));
  let saving = $state<"" | "save" | "remove">("");
  let saveError = $state("");
  const wanted = $derived(auto ? autoName : hostname.trim());
  const unsaved = $derived(auto ? !!wanted && wanted !== (site.publicHostname ?? "") : wanted !== (site.publicHostname ?? ""));

  async function put(name: string) {
    saving = name ? "save" : "remove";
    saveError = await setSitePublic(site, name);
    if (!saveError) hostname = site.publicHostname ?? "";
    saving = "";
  }
  // With an API token an unchanged name can be saved again: a name that is older than the token has no DNS record yet.
  const savable = $derived(!!wanted && (auto || unsaved));
  function save(e: SubmitEvent) {
    e.preventDefault();
    if (savable && !saving) void put(wanted);
  }

  // ---- my domain: a site that has its name already opens here ----
  const connector = $derived(app.connector);
  let mode = $state<"temporary" | "domain">(untrack(() => (site.publicHostname ? "domain" : "temporary")));
  const own = $derived(!!connector && (mode === "domain" || !temporary));
  let hostname = $state(untrack(() => site.publicHostname ?? ""));
  /** With an API token Zero2Dev makes the name, from a subdomain and a domain. */
  const auto = $derived(connector?.mode === "api");
  let autoName = $state("");
  const setUp = $derived(!!connector && (auto || connector.hasToken));
  let saving = $state<"" | "save" | "remove">("");
  let saveError = $state("");
  const wanted = $derived(auto ? autoName : hostname.trim());
  const unsaved = $derived(auto ? !!wanted && wanted !== (site.publicHostname ?? "") : wanted !== (site.publicHostname ?? ""));

  async function put(name: string) {
    saving = name ? "save" : "remove";
    saveError = await setSitePublic(site, name);
    if (!saveError) hostname = site.publicHostname ?? "";
    saving = "";
  }
  // With an API token an unchanged name can be saved again: a name that is older than the token has no DNS record yet.
  const savable = $derived(!!wanted && (auto || unsaved));
  function save(e: SubmitEvent) {
    e.preventDefault();
    if (savable && !saving) void put(wanted);
  }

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
    {#if connector && temporary}
      <fieldset class="seg mode">
        <legend class="sr-only">Kind of address</legend>
        <label><input type="radio" name="share-mode" value="temporary" bind:group={mode} />Temporary address</label>
        <label><input type="radio" name="share-mode" value="domain" bind:group={mode} />My domain</label>
      </fieldset>
    {/if}

    {#if !own}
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

      {@render missing()}
      {#if error}<div class="notice bad" role="alert" data-testid="share-error"><Icon name="alert" /><span>{error}</span></div>{/if}
    {:else if connector}
      {@const badge = connectorBadge(connector.state)}
      <p>Gives <b class="mono">{site.domain}</b> a fixed address on your own domain, such as <code>https://shop.yourdomain.com</code>. {auto ? "Zero2Dev sets it up in Cloudflare for you." : "Your domain has to be on Cloudflare."}</p>

      {#if !setUp}
        <div class="notice" data-testid="share-need-token">
          <Icon name="info" />
          <span>First set up your domain in Address settings. That is done once, for all sites.</span>
        </div>
      {:else}
        {@render missing()}
        <form id="public-form" class="field" onsubmit={save} novalidate>
          {#if auto}
            <DomainNameFields bind:name={autoName} current={site.publicHostname ?? ""} domain={site.domain} disabled={!!saving} invalid={!!saveError} onedit={() => (saveError = "")} />
          {:else}
            <label>
              <span class="label">Address on your domain</span>
              <input type="text" class="mono" bind:value={hostname} oninput={() => (saveError = "")} placeholder="shop.yourdomain.com" aria-invalid={!!saveError} autocomplete="off" autocapitalize="off" spellcheck="false" />
            </label>
          {/if}
          {#if saveError}<span class="err" role="alert" data-testid="public-error">{saveError}</span>{/if}
          {#if auto && saving}<span class="hint" role="status" data-testid="public-saving"><span class="spin" aria-hidden="true"></span> {saving === "save" ? "Setting this up in Cloudflare..." : "Removing it from Cloudflare..."}</span>{/if}
        </form>
      {/if}

      {#if site.publicHostname}
        {#if setUp}
          {#if auto}
            <p data-testid="public-saved"><a class="mono" href={publicUrl(site.publicHostname)} target="_blank" rel="noreferrer">{publicUrl(site.publicHostname)}</a> is the site's address on your domain.</p>
            {#if !unsaved}<span class="hint" data-testid="public-resave">Does it not open? Press <b>Save</b> to make its DNS record in Cloudflare. A name you saved before the API token has none yet.</span>{/if}
          {:else}
            <div class="values" data-testid="public-values">
              <h3>Now enter this in Cloudflare</h3>
              <p class="small">Open your tunnel there and add a public hostname with these values. <span class="mono">{publicUrl(site.publicHostname)}</span> then opens this site.</p>
              <dl>
                <dt>Public hostname</dt>
                <dd><code>{site.publicHostname}</code><CopyButton text={site.publicHostname} what="Public hostname" /></dd>
                <dt>Type</dt>
                <dd><code>HTTP</code></dd>
                <dt>Service URL</dt>
                <dd><code>{connector.service}</code><CopyButton text={connector.service} what="Service URL" /></dd>
              </dl>
              <span class="hint">Split into Subdomain and Domain there? Choose your domain, and put what comes before it in Subdomain. Type and URL in two boxes? Choose HTTP and enter <code>{hostAndPort(connector.service)}</code>.</span>
            </div>
          {/if}
          <div class="row wrap" data-testid="public-connector" data-state={connector.state}>
            <span>Your domain:</span>
            <span role="status"><span class="badge {badge.dot}"><span class="dot" aria-hidden="true"></span>{badge.word}</span></span>
            {#if connector.hasToken && !connectorRuns(connector.state)}
              <button class="btn sm" type="button" disabled={!installed} onclick={() => startConnector()} aria-label="Start the connection to your domain"><Icon name="play" size={14} /> Start</button>
            {/if}
          </div>
          {#if connector.error}<span class="err">{connector.error}</span>{/if}
        {:else}
          <p class="small">This site keeps the name <b class="mono">{site.publicHostname}</b>.</p>
        {/if}
        <div><button class="btn sm danger" type="button" disabled={!!saving} onclick={() => put("")}>Remove this address</button></div>
        {#if auto}<span class="hint">Also removes the DNS record that Zero2Dev made for it.</span>{/if}
      {/if}

      {#if setUp}
        <div class="notice warn">
          <Icon name="alert" />
          <span>Anyone who knows the address can open this site and everything it serves or passes on, for as long as the site is started and your domain is connected.</span>
        </div>
      {/if}
      {@render missing()}
      {#if error}<div class="notice bad" role="alert" data-testid="share-error"><Icon name="alert" /><span>{error}</span></div>{/if}
    {:else if connector}
      {@const badge = connectorBadge(connector.state)}
      <p>Gives <b class="mono">{site.domain}</b> a fixed address on your own domain, such as <code>https://shop.yourdomain.com</code>. {auto ? "Zero2Dev sets it up in Cloudflare for you." : "Your domain has to be on Cloudflare."}</p>

      {#if !setUp}
        <div class="notice" data-testid="share-need-token">
          <Icon name="info" />
          <span>First set up your domain in Address settings. That is done once, for all sites.</span>
        </div>
      {:else}
        {@render missing()}
        <form id="public-form" class="field" onsubmit={save} novalidate>
          {#if auto}
            <DomainNameFields bind:name={autoName} current={site.publicHostname ?? ""} domain={site.domain} disabled={!!saving} invalid={!!saveError} onedit={() => (saveError = "")} />
          {:else}
            <label>
              <span class="label">Address on your domain</span>
              <input type="text" class="mono" bind:value={hostname} oninput={() => (saveError = "")} placeholder="shop.yourdomain.com" aria-invalid={!!saveError} autocomplete="off" autocapitalize="off" spellcheck="false" />
            </label>
          {/if}
          {#if saveError}<span class="err" role="alert" data-testid="public-error">{saveError}</span>{/if}
          {#if auto && saving}<span class="hint" role="status" data-testid="public-saving"><span class="spin" aria-hidden="true"></span> {saving === "save" ? "Setting this up in Cloudflare..." : "Removing it from Cloudflare..."}</span>{/if}
        </form>
      {/if}

      {#if site.publicHostname}
        {#if setUp}
          {#if auto}
            <p data-testid="public-saved"><a class="mono" href={publicUrl(site.publicHostname)} target="_blank" rel="noreferrer">{publicUrl(site.publicHostname)}</a> is the site's address on your domain.</p>
            {#if !unsaved}<span class="hint" data-testid="public-resave">Does it not open? Press <b>Save</b> to make its DNS record in Cloudflare. A name you saved before the API token has none yet.</span>{/if}
          {:else}
            <div class="values" data-testid="public-values">
              <h3>Now enter this in Cloudflare</h3>
              <p class="small">Open your tunnel there and add a public hostname with these values. <span class="mono">{publicUrl(site.publicHostname)}</span> then opens this site.</p>
              <dl>
                <dt>Public hostname</dt>
                <dd><code>{site.publicHostname}</code><CopyButton text={site.publicHostname} what="Public hostname" /></dd>
                <dt>Type</dt>
                <dd><code>HTTP</code></dd>
                <dt>Service URL</dt>
                <dd><code>{connector.service}</code><CopyButton text={connector.service} what="Service URL" /></dd>
              </dl>
              <span class="hint">Split into Subdomain and Domain there? Choose your domain, and put what comes before it in Subdomain. Type and URL in two boxes? Choose HTTP and enter <code>{hostAndPort(connector.service)}</code>.</span>
            </div>
          {/if}
          <div class="row wrap" data-testid="public-connector" data-state={connector.state}>
            <span>Your domain:</span>
            <span role="status"><span class="badge {badge.dot}"><span class="dot" aria-hidden="true"></span>{badge.word}</span></span>
            {#if connector.hasToken && !connectorRuns(connector.state)}
              <button class="btn sm" type="button" disabled={!installed} onclick={() => startConnector()} aria-label="Start the connection to your domain"><Icon name="play" size={14} /> Start</button>
            {/if}
          </div>
          {#if connector.error}<span class="err">{connector.error}</span>{/if}
        {:else}
          <p class="small">This site keeps the name <b class="mono">{site.publicHostname}</b>.</p>
        {/if}
        <div><button class="btn sm danger" type="button" disabled={!!saving} onclick={() => put("")}>Remove this address</button></div>
        {#if auto}<span class="hint">Also removes the DNS record that Zero2Dev made for it.</span>{/if}
      {/if}

      {#if setUp}
        <div class="notice warn">
          <Icon name="alert" />
          <span>Anyone who knows the address can open this site and everything it serves or passes on, for as long as the site is started and your domain is connected.</span>
        </div>
      {/if}
    {/if}
  </div>
  {#snippet footer()}
    {#if !own}
      <button class="btn" type="button" onclick={onclose}>Cancel</button>
      <button class="btn primary" type="button" disabled={busy || !ready} onclick={start} data-testid="share-go">{#if busy}<span class="spin" aria-hidden="true"></span> Starting...{:else}Start sharing{/if}</button>
    {:else if setUp}
      <button class="btn" type="button" onclick={onclose}>{unsaved ? "Cancel" : "Close"}</button>
      <button class="btn primary" type="submit" form="public-form" disabled={!!saving || !savable}>{#if saving === "save"}<span class="spin" aria-hidden="true"></span> Saving...{:else}Save{/if}</button>
    {:else}
      <button class="btn" type="button" onclick={onclose}>Cancel</button>
      <button class="btn primary" type="button" onclick={onsetup}>Set up your domain</button>
    {/if}
    {#if !own}
      <button class="btn" type="button" onclick={onclose}>Cancel</button>
      <button class="btn primary" type="button" disabled={busy || !ready} onclick={start} data-testid="share-go">{#if busy}<span class="spin" aria-hidden="true"></span> Starting...{:else}Start sharing{/if}</button>
    {:else if setUp}
      <button class="btn" type="button" onclick={onclose}>{unsaved ? "Cancel" : "Close"}</button>
      <button class="btn primary" type="submit" form="public-form" disabled={!!saving || !savable}>{#if saving === "save"}<span class="spin" aria-hidden="true"></span> Saving...{:else}Save{/if}</button>
    {:else}
      <button class="btn" type="button" onclick={onclose}>Cancel</button>
      <button class="btn primary" type="button" onclick={onsetup}>Set up your domain</button>
    {/if}
  {/snippet}
</Modal>

{#snippet missing()}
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
{/snippet}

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
  .mode {
    justify-self: start;
    margin: 0;
  }
  form.field {
    margin: 0;
    gap: 8px;
  }
  .values {
    display: grid;
    gap: 8px;
    min-width: 0;
    padding: 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
  }
  h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }
  dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 4px 12px;
    margin: 0;
  }
  dt {
    color: var(--muted);
  }
  dd {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    margin: 0;
  }
  code {
    overflow-wrap: anywhere;
  }
  .mode {
    justify-self: start;
    margin: 0;
  }
  form.field {
    margin: 0;
    gap: 8px;
  }
  .values {
    display: grid;
    gap: 8px;
    min-width: 0;
    padding: 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
  }
  h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }
  dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 4px 12px;
    margin: 0;
  }
  dt {
    color: var(--muted);
  }
  dd {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    margin: 0;
  }
  code {
    overflow-wrap: anywhere;
  }
</style>
