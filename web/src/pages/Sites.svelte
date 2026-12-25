<script lang="ts">
  import { api } from "../lib/api";
  import { setAllSites, startAllSites, startSite, stopSite } from "../lib/actions";
  import { consumeFlag, consumeNewFlag, router, takeParam } from "../lib/router.svelte";
  import { app, attempt, lists, loadSites, loadStatus } from "../lib/store.svelte";
  import type { Site } from "../lib/types";
  import { setAllSites, startAllSites, startSite, stopSite } from "../lib/actions";
  import { consumeFlag, consumeNewFlag, router, takeParam } from "../lib/router.svelte";
  import { app, attempt, lists, loadSites, loadStatus } from "../lib/store.svelte";
  import type { Site } from "../lib/types";
  import AddressSettings from "../ui/AddressSettings.svelte";
  import ConfirmDialog from "../ui/ConfirmDialog.svelte";
  import Icon from "../ui/Icon.svelte";
  import KindIcon from "../ui/KindIcon.svelte";
  import { defaultEnding, isSiteServerService, lacksHostsLine, NO_HOSTS_LINE, serverLabel, siteAction, siteHealth, siteServer } from "../lib/sites";
  import { publicBlocker, publicUrl } from "../lib/tunnel";
  import { siteTargetOf } from "../lib/ux";
  import PageHead from "../ui/PageHead.svelte";
  import ShareDialog from "../ui/ShareDialog.svelte";
  import SharePanel from "../ui/SharePanel.svelte";
  import WebAddress from "../ui/WebAddress.svelte";
  import ShareDialog from "../ui/ShareDialog.svelte";
  import SharePanel from "../ui/SharePanel.svelte";
  import WebAddress from "../ui/WebAddress.svelte";
  import SiteForm from "./SiteForm.svelte";

  let editing = $state<Site | "new" | null>(null);
  let deleting = $state<Site | null>(null);
  /** The address settings dialog, open at one of its parts or at the top. */
  let addresses = $state<{ part?: "hosts" | "server" | "domain" } | null>(null);
  /** The site to share. By id: a link can ask for it before the list is there. */
  let shareId = $state("");
  const sharing = $derived(lists.sites.find((s) => s.id === shareId));
  // #/sites?new, ?addresses, ?hosts, ?server, ?domain and ?share=<id>, also when the page is open already (New, the search).
  $effect(() => {
    void router.route;
    if (consumeNewFlag()) editing = "new";
    if (consumeFlag("addresses")) addresses = {};
    if (consumeFlag("hosts")) addresses = { part: "hosts" };
    if (consumeFlag("server")) addresses = { part: "server" };
    if (consumeFlag("domain")) addresses = { part: "domain" };
    const id = takeParam("share");
    if (id) shareId = id;
  });

  // Caddy or nginx serves the sites (Address settings, Advanced).
  const server = $derived(siteServer(app.settings));
  const serverName = $derived(serverLabel(server));
  const hasServerRuntime = $derived(lists.runtimes.some((r) => r.kind === server));
  const serverService = $derived(lists.services.find((s) => isSiteServerService(s, server)));
  const serverRunning = $derived(serverService?.state === "running");

  // One button per site: Start switches it on and starts what it needs, Stop takes its address offline.
  let working = $state<string | null>(null);
  async function run(s: Site, action: "start" | "stop") {
    working = s.id;
    try {
      await (action === "start" ? startSite(s) : stopSite(s));
    } finally {
      working = null;
    }
  // One button per site: Start switches it on and starts what it needs, Stop takes its address offline.
  let working = $state<string | null>(null);
  async function run(s: Site, action: "start" | "stop") {
    working = s.id;
    try {
      await (action === "start" ? startSite(s) : stopSite(s));
    } finally {
      working = null;
    }
  }

  // Start all and Stop all change every site with one config write and one site server restart.
  const startableCount = $derived(lists.sites.filter((s) => siteAction(s, lists.services, server) === "start").length);
  const enabledCount = $derived(lists.sites.filter((s) => s.enabled).length);
  // Start all and Stop all change every site with one config write and one site server restart.
  const startableCount = $derived(lists.sites.filter((s) => siteAction(s, lists.services, server) === "start").length);
  const enabledCount = $derived(lists.sites.filter((s) => s.enabled).length);
  let bulk = $state(false);
  async function all(on: boolean) {
    bulk = true;
    try {
      await (on ? startAllSites() : setAllSites(false));
      await (on ? startAllSites() : setAllSites(false));
    } finally {
      bulk = false;
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    const s = deleting;
    deleting = null;
    const ok = await attempt(async () => {
      await api.deleteSite(s.id);
      return true;
    }, `${s.name} deleted.`);
    if (ok) {
      await loadSites();
      void loadStatus();
    }
  }
</script>

<PageHead sub="Friendly addresses like shop.localhost for your services, ports or folders.">
  {#if lists.sites.length > 0}
    <button class="btn" type="button" disabled={bulk || startableCount === 0} onclick={() => all(true)} aria-label="Start all sites" title="Switches every site on and starts what they need" data-testid="enable-all"><Icon name="play" size={14} /> Start all</button>
    <button class="btn" type="button" disabled={bulk || enabledCount === 0} onclick={() => all(false)} aria-label="Stop all sites" title="Takes every address offline; services keep running" data-testid="disable-all"><Icon name="stop" size={14} /> Stop all</button>
    <button class="btn" type="button" disabled={bulk || startableCount === 0} onclick={() => all(true)} aria-label="Start all sites" title="Switches every site on and starts what they need" data-testid="enable-all"><Icon name="play" size={14} /> Start all</button>
    <button class="btn" type="button" disabled={bulk || enabledCount === 0} onclick={() => all(false)} aria-label="Stop all sites" title="Takes every address offline; services keep running" data-testid="disable-all"><Icon name="stop" size={14} /> Stop all</button>
  {/if}
  <button class="btn" type="button" onclick={() => (addresses = {})} title="Ports, endings, the hosts file, the site server and HTTPS" data-testid="address-button"><Icon name="settings" size={14} /> Address settings</button>
  <button class="btn" class:primary={lists.sites.length > 0} onclick={() => (editing = "new")} data-tour="new-site"><Icon name="plus" /> New site</button>
  <button class="btn" type="button" onclick={() => (addresses = {})} title="Ports, endings, the hosts file, the site server and HTTPS" data-testid="address-button"><Icon name="settings" size={14} /> Address settings</button>
  <button class="btn" class:primary={lists.sites.length > 0} onclick={() => (editing = "new")} data-tour="new-site"><Icon name="plus" /> New site</button>
</PageHead>

{#if app.loaded.runtimes && !hasServerRuntime}
  <div class="notice warn server" role="note" data-server={server}>
    <Icon name="alert" />
    <span class="grow">Sites need <b>{serverName}</b> to run, and it is not installed yet.</span>
    <a class="btn sm" href="#/runtimes?find={serverName}">Install {serverName}</a>
    <button class="btn sm ghost" type="button" onclick={() => (addresses = { part: "server" })}>Use {server === "nginx" ? "Caddy" : "nginx"} instead</button>
    <a class="btn sm" href="#/runtimes?find={serverName}">Install {serverName}</a>
    <button class="btn sm ghost" type="button" onclick={() => (addresses = { part: "server" })}>Use {server === "nginx" ? "Caddy" : "nginx"} instead</button>
  </div>
{:else if hasServerRuntime && !serverRunning}
  <div class="notice warn server" role="note" data-server={server}>
    <Icon name="alert" />
    {#if serverService}
      <span class="grow"><b>{serverService.name}</b> is not running, so your sites cannot be opened.{#if lists.sites.length} Start on a site starts it too.{/if}</span>
      <span class="grow"><b>{serverService.name}</b> is not running, so your sites cannot be opened.{#if lists.sites.length} Start on a site starts it too.{/if}</span>
    {:else}
      <span class="grow">Setting up the {serverName} service...</span>
    {/if}
  </div>
{:else if serverRunning}
  <p class="quiet muted small" role="note" data-server={server}>
{:else if serverRunning}
  <p class="quiet muted small" role="note" data-server={server}>
    <KindIcon kind={server} size={14} />
    <span>Served by {serverName}: HTTP on port {app.settings?.proxyHttpPort ?? 8080}, HTTPS on {app.settings?.proxyHttpsPort ?? 8443}.</span>
    <span>Served by {serverName}: HTTP on port {app.settings?.proxyHttpPort ?? 8080}, HTTPS on {app.settings?.proxyHttpsPort ?? 8443}.</span>
  </p>
{/if}

{#if app.loaded.sites && lists.sites.length === 0}
  <div class="card empty">
    <h2>No sites yet</h2>
    <p>A site gives a folder or service a friendly address such as <code>shop.{defaultEnding(app.settings?.domainSuffix)}</code>. Browsers resolve <code>.localhost</code> names with no hosts-file edit.</p>
    <p>A site gives a folder or service a friendly address such as <code>shop.{defaultEnding(app.settings?.domainSuffix)}</code>. Browsers resolve <code>.localhost</code> names with no hosts-file edit.</p>
    <button class="btn primary" onclick={() => (editing = "new")} data-tour="new-site"><Icon name="plus" /> Create a site</button>
  </div>
{:else}
  <div class="card t-wrap">
    <table class="t foldable">
    <table class="t foldable">
      <thead><tr><th>Site</th><th>Points to</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>
        {#each lists.sites as s (s.id)}
          {@const h = siteHealth(s, lists.services, server, hasServerRuntime, app.hosts)}
          {@const noLine = lacksHostsLine(s, app.hosts)}
          {@const act = siteAction(s, lists.services, server)}
          {@const t = lists.tunnels.find((x) => x.siteId === s.id)}
          {@const tg = siteTargetOf(s)}
          {@const svc = tg === "service" ? lists.services.find((x) => x.id === s.serviceId) : undefined}
          <tr class:shared={!!t} data-site={s.domain}>
            <td class="name">
          {@const h = siteHealth(s, lists.services, server, hasServerRuntime, app.hosts)}
          {@const noLine = lacksHostsLine(s, app.hosts)}
          {@const act = siteAction(s, lists.services, server)}
          {@const t = lists.tunnels.find((x) => x.siteId === s.id)}
          {@const tg = siteTargetOf(s)}
          {@const svc = tg === "service" ? lists.services.find((x) => x.id === s.serviceId) : undefined}
          <tr class:shared={!!t} data-site={s.domain}>
            <td class="name">
              <div class="cell-title">{s.name}</div>
              {#if s.enabled}<a class="mono addr" class:down={h.state === "down"} href={s.url} target="_blank" rel="noreferrer"><WebAddress url={s.url} /> <Icon name="external" size={12} /></a>{:else}<span class="mono addr muted"><WebAddress url={s.url} /></span>{/if}
              {#if s.publicHostname}
                {@const why = publicBlocker(s, app.connector)}
                {@const url = publicUrl(s.publicHostname)}
                <div>
                  {#if why}<span class="mono addr muted" data-testid="public-address"><WebAddress {url} /></span> <span class="muted small">({why})</span>
                  {:else}<a class="mono addr" href={url} target="_blank" rel="noreferrer" data-testid="public-link"><WebAddress {url} /> <Icon name="external" size={12} /></a>{/if}
                </div>
              {/if}
            </td>
            <td class="wide points">
              {#if tg === "folder"}<span class="muted">Folder</span> <span class="path">{s.root}</span>
              {:else if tg === "port"}<span class="muted">Port</span> <span class="mono">{s.upstreamPort}</span>
              {:else if svc}<span class="svc"><KindIcon kind={svc.kind} size={16} /><a href="#/services/{encodeURIComponent(svc.id)}">{svc.name}</a>{#if svc.port}<span class="mono muted small">:{svc.port}</span>{/if}</span>
              {:else}<span class="muted">A deleted service</span>{/if}
            </td>
            <td class="health-cell" data-testid="site-status" data-state={h.state}>
              <span class="health">
                <span class="sd {h.state === 'live' ? 'running' : 'stopped'}" aria-hidden="true"></span>
                <span class="word" class:muted={h.state === "off"}>{h.text}</span>
                {#if t && t.state !== "failed"}<span class="badge accent" title="Has a public address that anyone can open"><Icon name="share" size={12} /> shared</span>{/if}
              </span>
              {#if noLine}
                <!-- the status names the first thing in the way; when that is something else, the missing line is said below it -->
                <span class="health line" data-testid="needs-hosts">
                  {#if h.text !== NO_HOSTS_LINE}<span class="small muted">{NO_HOSTS_LINE} either</span>{/if}
                  <button class="btn sm" type="button" onclick={() => (addresses = { part: "hosts" })} title="{s.domain} opens only when the Windows hosts file has a line for it">{app.hosts?.enabled ? "See why" : "Add the line"}</button>
                </span>
              {/if}
              </span>
              {#if noLine}
                <!-- the status names the first thing in the way; when that is something else, the missing line is said below it -->
                <span class="health line" data-testid="needs-hosts">
                  {#if h.text !== NO_HOSTS_LINE}<span class="small muted">{NO_HOSTS_LINE} either</span>{/if}
                  <button class="btn sm" type="button" onclick={() => (addresses = { part: "hosts" })} title="{s.domain} opens only when the Windows hosts file has a line for it">{app.hosts?.enabled ? "See why" : "Add the line"}</button>
                </span>
              {/if}
            </td>
            <td class="actions">
              <button class="btn sm main" type="button" disabled={bulk || working !== null} onclick={() => run(s, act)} aria-label="{act === 'start' ? 'Start' : 'Stop'} site {s.name}" title={act === "start" ? "Switches it on and starts what it needs" : "Takes the address offline; services keep running"} data-testid="site-run"><Icon name={act === "start" ? "play" : "stop"} size={14} /> {act === "start" ? "Start" : "Stop"}</button>
              <!-- the place of Share is kept, so the buttons beside it do not move when it comes and goes -->
              <span class="share-slot">{#if (s.enabled && !t) || s.publicHostname}<button class="btn sm" onclick={() => (shareId = s.id)} aria-label="Share {s.name}" title={s.publicHostname ? "The site's public addresses" : "Gives the site a public address for a few hours"} data-testid="share-site"><Icon name="share" size={14} /> Share</button>{/if}</span>
              <button class="btn sm ghost icon" onclick={() => (editing = s)} aria-label="Edit {s.name}" title="Edit"><Icon name="edit" size={14} /></button>
              <button class="btn sm ghost icon danger" onclick={() => (deleting = s)} aria-label="Delete {s.name}" title="Delete"><Icon name="trash" size={14} /></button>
            </td>
          </tr>
          {#if t}
            <tr class="share-row" data-share={s.domain}>
              <td class="wide" colspan="4"><SharePanel site={s} tunnel={t} onretry={() => (shareId = s.id)} /></td>
              <td class="wide" colspan="4"><SharePanel site={s} tunnel={t} onretry={() => (shareId = s.id)} /></td>
            </tr>
          {/if}
        {/each}
      </tbody>
    </table>
  </div>
{/if}

{#if addresses}
  <AddressSettings part={addresses.part} onclose={() => (addresses = null)} />
  <AddressSettings part={addresses.part} onclose={() => (addresses = null)} />
{/if}
{#if sharing}
  {@const shared = lists.tunnels.some((x) => x.siteId === sharing.id && x.state !== "failed")}
  <ShareDialog
    site={sharing}
    temporary={!sharing.publicHostname || (sharing.enabled && !shared)}
    onclose={() => (shareId = "")}
    onstarted={() => (shareId = "")}
    onsetup={() => {
      shareId = "";
      addresses = { part: "domain" };
    }}
  />
{/if}
{#if editing}
  <SiteForm site={editing === "new" ? undefined : editing} onsaved={() => (editing = null)} oncancel={() => (editing = null)} />
{/if}
{#if deleting}
  <ConfirmDialog title="Delete {deleting.name}?" message="The domain {deleting.domain} stops working. The folder or service it pointed at is not touched." confirmLabel="Delete site" onconfirm={confirmDelete} oncancel={() => (deleting = null)} />
{/if}

<style>
  .server {
    margin-bottom: 16px;
    margin-bottom: 16px;
    align-items: center;
    flex-wrap: wrap;
  }
  .server .grow {
    flex: 1 1 220px;
  }
  .server .grow {
    flex: 1 1 220px;
  }
  .server :global(svg) {
    flex: none;
  }
  .quiet {
  .quiet {
    display: flex;
    align-items: flex-start;
    align-items: flex-start;
    gap: 6px;
    margin: -8px 0 16px;
  }
  .quiet :global(.kind-icon) {
    margin-top: 3px;
    margin: -8px 0 16px;
  }
  .quiet :global(.kind-icon) {
    margin-top: 3px;
  }
  .addr {
    font-size: 12px;
    line-height: 20px;
  .addr {
    font-size: 12px;
    line-height: 20px;
    overflow-wrap: anywhere;
  }
  /* long addresses take a second line before they push the buttons out of the table */
  td.name {
    min-width: 200px;
  }
  .addr.down {
    color: var(--muted);
  /* long addresses take a second line before they push the buttons out of the table */
  td.name {
    min-width: 200px;
  }
  .addr.down {
    color: var(--muted);
  }
  .svc {
    display: inline-flex;
  .svc {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    gap: 8px;
  }
  .svc a {
    color: var(--text);
  .svc a {
    color: var(--text);
  }
  .health {
    display: inline-flex;
  .health {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    gap: 4px 8px;
  }
  /* a status of two lines stays beside its dot */
  .health > .sd {
    align-self: flex-start;
    margin-top: 7px;
  }
  .health > .word {
    max-width: calc(100% - 16px);
  /* a status of two lines stays beside its dot */
  .health > .sd {
    align-self: flex-start;
    margin-top: 7px;
  }
  .health > .word {
    max-width: calc(100% - 16px);
  }
  .main {
    min-width: 66px;
  .main {
    min-width: 66px;
  }
  .share-slot {
    display: inline-flex;
    min-width: 72px;
  }
  /* A shared site and its public address read as one block: no line between the two. */
  .t tr.shared > td {
    border-bottom: 0;
  }
  .t tr.share-row > td {
    padding-top: 0;
  }
  .t tr.share-row:hover > td,
  .t tr.shared:hover > td {
    background: none;
  }
  /* Folded rows: the name and address, what it points to, its status, then the buttons on their own line. */
  @container t-wrap (max-width: 680px) {
    .t tr td.name {
  .share-slot {
    display: inline-flex;
    min-width: 72px;
  }
  /* A shared site and its public address read as one block: no line between the two. */
  .t tr.shared > td {
    border-bottom: 0;
  }
  .t tr.share-row > td {
    padding-top: 0;
  }
  .t tr.share-row:hover > td,
  .t tr.shared:hover > td {
    background: none;
  }
  /* Folded rows: the name and address, what it points to, its status, then the buttons on their own line. */
  @container t-wrap (max-width: 680px) {
    .t tr td.name {
      min-width: 0;
      grid-row: 1;
      grid-column: 1 / -1;
      grid-row: 1;
      grid-column: 1 / -1;
    }
    .t tr td.health-cell {
      grid-row: 3;
      grid-column: 1 / -1;
    .t tr td.health-cell {
      grid-row: 3;
      grid-column: 1 / -1;
    }
    .t tr td.actions {
      grid-row: 4;
      grid-column: 1 / -1;
    .t tr td.actions {
      grid-row: 4;
      grid-column: 1 / -1;
      justify-content: flex-start;
      flex-wrap: wrap;
      flex-wrap: wrap;
    }
    .t tr.shared {
    .t tr.shared {
      border-bottom: 0;
    }
    .t tr.share-row {
      padding-top: 0;
    }
    .t tr.share-row {
      padding-top: 0;
    }
  }
</style>
