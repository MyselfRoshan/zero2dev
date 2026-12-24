<script lang="ts">
  import { onMount } from "svelte";
  import { api } from "../lib/api";
  import { setAllSites } from "../lib/actions";
  import { consumeFlag, consumeNewFlag } from "../lib/router.svelte";
  import { app, attempt, errMessage, hostsSignal, lists, loadSites, loadStatus, toast, tunnelSignal } from "../lib/store.svelte";
  import { endsAtText, remainingText, tunnelPhase } from "../lib/tunnel";
  import ShareDialog from "../ui/ShareDialog.svelte";
  import AddressSettings from "../ui/AddressSettings.svelte";
  import type { HostsStatus, Site, Tunnel } from "../lib/types";
  import ConfirmDialog from "../ui/ConfirmDialog.svelte";
  import Icon from "../ui/Icon.svelte";
  import KindIcon from "../ui/KindIcon.svelte";
  import { isSiteServerService, serverLabel, siteServer } from "../lib/sites";
  import { siteTargetOf } from "../lib/ux";
  import PageHead from "../ui/PageHead.svelte";
  import ServiceControls from "../ui/ServiceControls.svelte";
  import SiteForm from "./SiteForm.svelte";

  let editing = $state<Site | "new" | null>(null);
  let deleting = $state<Site | null>(null);
  /** The address settings dialog; advanced: with the site server and HTTPS unfolded. */
  let addresses = $state<{ advanced: boolean } | null>(null);
  onMount(() => {
    if (consumeNewFlag()) editing = "new";
    if (consumeFlag("addresses")) addresses = { advanced: false };
    if (consumeFlag("server")) addresses = { advanced: true };
  });

  // A domain that does not end in .localhost opens only with a line in the Windows hosts file (Address settings).
  let hosts = $state<HostsStatus | null>(null);
  $effect(() => {
    void hostsSignal.n; // read again on every hosts.changed
    api.getHosts().then((h) => (hosts = h), () => (hosts = null));
  });
  const needsHostsLine = (s: Site) =>
    s.enabled && hosts?.supported !== false && !/(^|\.)localhost$/.test(s.domain) && !(hosts?.entries ?? []).includes(s.domain);

  // Sites shared through a Cloudflare quick tunnel (Share), read again on every tunnel.changed event, and a clock
  // for the time left.
  let tunnels = $state<Tunnel[]>([]);
  let sharing = $state<Site | null>(null);
  let now = $state(Date.now());
  $effect(() => {
    void tunnelSignal.n;
    api.listTunnels().then((t) => (tunnels = t), () => (tunnels = []));
  });
  $effect(() => {
    const id = setInterval(() => (now = Date.now()), 30000);
    return () => clearInterval(id);
  });
  const tunnelOf = (s: Site) => tunnels.find((t) => t.siteId === s.id);
  const cloudflaredInstalled = $derived(lists.runtimes.some((r) => r.kind === "cloudflared"));
  async function stopSharing(s: Site) {
    try {
      await api.stopSharing(s.id);
      toast("success", `${s.name} is not shared any more.`);
    } catch (e) {
      toast("error", errMessage(e));
    }
  }
  async function copyAddress(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast("success", "Address copied.");
    } catch {
      toast("error", "Could not copy to the clipboard in this browser context.");
    }
  }

  // Caddy or nginx serves the sites (Address settings, Advanced).
  const server = $derived(siteServer(app.settings));
  const serverName = $derived(serverLabel(server));
  const hasServerRuntime = $derived(lists.runtimes.some((r) => r.kind === server));
  const serverService = $derived(lists.services.find((s) => isSiteServerService(s, server)));
  const serverRunning = $derived(serverService?.state === "running");

  function target(s: Site): { kind: string; text: string } {
    const t = siteTargetOf(s);
    if (t === "folder") return { kind: "Folder", text: s.root };
    if (t === "service") {
      const svc = lists.services.find((x) => x.id === s.serviceId);
      return { kind: "Service", text: svc ? `${svc.name}${svc.port ? ` (:${svc.port})` : ""}` : "deleted service" };
    }
    return { kind: "Port", text: String(s.upstreamPort) };
  }

  // Switching a site on or off works like starting or stopping a service: one click, no form.
  let toggling = $state<string | null>(null);
  async function toggle(s: Site) {
    toggling = s.id;
    const on = !s.enabled;
    const r = await attempt(() => (on ? api.enableSite(s.id) : api.disableSite(s.id)), `${s.name} ${on ? "enabled" : "disabled"}.`);
    toggling = null;
    if (r) await loadSites();
  }

  // Enable all and Disable all change every site with one config write and one site server restart.
  const disabledCount = $derived(lists.sites.filter((s) => !s.enabled).length);
  const enabledCount = $derived(lists.sites.length - disabledCount);
  let bulk = $state(false);
  async function all(on: boolean) {
    bulk = true;
    try {
      await setAllSites(on);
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
    <button class="btn" type="button" disabled={bulk || disabledCount === 0} onclick={() => all(true)} aria-label="Enable all sites" title="Switches every site on with one restart of the site server" data-testid="enable-all"><Icon name="play" size={14} /> Enable all</button>
    <button class="btn" type="button" disabled={bulk || enabledCount === 0} onclick={() => all(false)} aria-label="Disable all sites" title="Switches every site off with one restart of the site server" data-testid="disable-all"><Icon name="stop" size={14} /> Disable all</button>
  {/if}
  <button class="btn" type="button" onclick={() => (addresses = { advanced: false })} data-testid="address-button"><Icon name="settings" size={14} /> Address settings</button>
  <button class="btn primary" onclick={() => (editing = "new")} data-tour="new-site"><Icon name="plus" /> New site</button>
</PageHead>

{#if app.loaded.runtimes && !hasServerRuntime}
  <div class="notice warn server" role="note" data-server={server}>
    <Icon name="alert" />
    <span class="grow">Sites need <b>{serverName}</b> to run, and it is not installed yet.</span>
    <a class="btn sm" href="#/runtimes">Install {serverName}</a>
    <button class="btn sm ghost" type="button" onclick={() => (addresses = { advanced: true })}>Use {server === "nginx" ? "Caddy" : "nginx"} instead</button>
  </div>
{:else if hasServerRuntime && !serverRunning}
  <div class="notice warn server" role="note" data-server={server}>
    <Icon name="alert" />
    {#if serverService}
      <span class="grow"><b>{serverService.name}</b> is not running, so your sites cannot be opened.</span>
      <ServiceControls service={serverService} />
    {:else}
      <span class="grow">Setting up the {serverName} service...</span>
    {/if}
  </div>
{:else}
  <p class="server-line small muted" role="note" data-server={server}>
    <KindIcon kind={server} size={14} />
    <span>{serverName} is running: HTTP on port {app.settings?.proxyHttpPort ?? 8080}, HTTPS on {app.settings?.proxyHttpsPort ?? 8443}.</span>
    <button class="linkish" type="button" onclick={() => (addresses = { advanced: false })}>Change</button>
  </p>
{/if}

{#if app.loaded.sites && lists.sites.length === 0}
  <div class="card empty">
    <h2>No sites yet</h2>
    <p>A site gives a folder or service a friendly address such as <code>shop.{app.settings?.domainSuffix?.split(/[\s,]+/)[0] ?? "localhost"}</code>. Browsers resolve <code>.localhost</code> names with no hosts-file edit.</p>
    <button class="btn primary" onclick={() => (editing = "new")} data-tour="new-site"><Icon name="plus" /> Create a site</button>
  </div>
{:else}
  <div class="card t-wrap">
    <table class="t sites">
      <thead><tr><th>Site</th><th>Points to</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>
        {#each lists.sites as s (s.id)}
          {@const tg = target(s)}
          {@const t = tunnelOf(s)}
          <tr class="site" class:shared={!!t} data-site={s.domain}>
            <td class="main">
              <div class="cell-title">{s.name}</div>
              <div class="address mono">
                {#if s.enabled}<a href={s.url} target="_blank" rel="noreferrer">{s.url} <Icon name="external" size={12} /></a>{:else}<span class="muted">{s.url}</span>{/if}
              </div>
              {#if needsHostsLine(s)}
                <div class="hosts-hint small" data-testid="needs-hosts"><Icon name="alert" size={12} /> <span>Opens only with a line in the hosts file. <button class="linkish" type="button" onclick={() => (addresses = { advanced: false })}>Turn it on</button></span></div>
              {/if}
            </td>
            <td class="points"><span class="muted small">{tg.kind}</span> <span class={tg.kind === "Service" ? "" : "path"}>{tg.text}</span></td>
            <td class="status">
              <div class="badges">
                {#if s.enabled}<span class="badge running"><span class="dot"></span>enabled</span>{:else}<span class="badge stopped"><span class="dot"></span>disabled</span>{/if}
                {#if t && t.state !== "failed"}<span class="badge accent" title="Has a public address that anyone can open"><Icon name="share" size={12} /> shared</span>{/if}
              </div>
            </td>
            <td class="actions">
              <div class="btns">
                {#if s.enabled}
                  {#if !t}
                    <button class="btn sm" onclick={() => (sharing = s)} aria-label="Share {s.name}" title="Gives the site a public address for a few hours" data-testid="share-site"><Icon name="share" size={14} /> Share</button>
                  {/if}
                  <button class="btn sm" disabled={toggling === s.id} onclick={() => toggle(s)} aria-label="Disable {s.name}"><Icon name="stop" size={14} /> Disable</button>
                {:else}
                  <button class="btn sm" disabled={toggling === s.id} onclick={() => toggle(s)} aria-label="Enable {s.name}"><Icon name="play" size={14} /> Enable</button>
                {/if}
                <button class="btn sm ghost icon" onclick={() => (editing = s)} aria-label="Edit {s.name}" title="Edit"><Icon name="edit" size={14} /></button>
                <button class="btn sm ghost icon danger" onclick={() => (deleting = s)} aria-label="Delete {s.name}" title="Delete"><Icon name="trash" size={14} /></button>
              </div>
            </td>
          </tr>
          {#if t}
            {@const phase = tunnelPhase(t)}
            <tr class="share-row" data-share={s.domain}>
              <td colspan="4">
                <div class="notice share" class:warn={phase === "slow"} class:bad={phase === "failed"} data-testid="tunnel-row" data-state={t.state} data-phase={phase}>
                  {#if phase === "starting" || phase === "waiting"}
                    <span class="spin" aria-hidden="true"></span>
                  {:else if phase === "ready"}
                    <Icon name="share" />
                  {:else}
                    <Icon name="alert" />
                  {/if}
                  <div class="grow share-text" aria-live="polite">
                    {#if phase === "ready"}
                      <div><b>Public address</b> <a class="mono" href={t.url} target="_blank" rel="noreferrer" data-testid="tunnel-url">{t.url}</a></div>
                      <div class="small muted" data-testid="tunnel-left">Shared for another {remainingText(t.endsAt, now)} (until {endsAtText(t.endsAt)}). Anyone with the address can open the site.</div>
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
                  <div class="share-actions">
                    {#if phase === "ready"}
                      <button class="btn sm" type="button" onclick={() => copyAddress(t.url)} aria-label="Copy the public address of {s.name}"><Icon name="copy" size={14} /> Copy link</button>
                    {:else if phase === "failed"}
                      <button class="btn sm" type="button" onclick={() => (sharing = s)} aria-label="Try sharing {s.name} again"><Icon name="restart" size={14} /> Try again</button>
                    {/if}
                    <button class="btn sm" type="button" onclick={() => stopSharing(s)} aria-label={phase === "failed" ? `Dismiss the sharing error of ${s.name}` : `Stop sharing ${s.name}`} data-testid="stop-sharing"><Icon name={phase === "failed" ? "x" : "stop"} size={14} /> {phase === "failed" ? "Dismiss" : "Stop sharing"}</button>
                  </div>
                </div>
              </td>
            </tr>
          {/if}
        {/each}
      </tbody>
    </table>
  </div>
{/if}

{#if addresses}
  <AddressSettings advanced={addresses.advanced} onclose={() => (addresses = null)} />
{/if}
{#if sharing}
  <ShareDialog site={sharing} installed={cloudflaredInstalled} serverRunning={serverRunning} onclose={() => (sharing = null)} onstarted={() => (sharing = null)} />
{/if}
{#if editing}
  <SiteForm site={editing === "new" ? undefined : editing} onsaved={() => (editing = null)} oncancel={() => (editing = null)} />
{/if}
{#if deleting}
  <ConfirmDialog title="Delete {deleting.name}?" message="The domain {deleting.domain} stops working. The folder or service it pointed at is not touched." confirmLabel="Delete site" onconfirm={confirmDelete} oncancel={() => (deleting = null)} />
{/if}

<style>
  .server {
    margin-bottom: 14px;
    align-items: center;
    flex-wrap: wrap;
  }
  .server :global(svg) {
    flex: none;
  }
  .server-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 0 0 12px;
  }
  .address {
    overflow-wrap: anywhere;
  }
  .hosts-hint {
    display: flex;
    gap: 6px;
    margin-top: 4px;
    color: var(--warn);
  }
  .hosts-hint > :global(svg) {
    flex: none;
    margin-top: 4px;
  }
  .badges,
  .btns,
  .share-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .badges {
    flex-wrap: wrap;
  }
  .btns {
    justify-content: flex-end;
  }

  /* A shared site and its panel read as one block: no line between the two. */
  .sites tr.shared > td {
    border-bottom: 0;
    padding-bottom: 6px;
  }
  .sites .share-row > td {
    padding-top: 0;
    background: none;
  }
  .share {
    flex-wrap: wrap;
    align-items: center;
  }
  .share > :global(svg),
  .share > .spin {
    flex: none;
    margin-top: 0;
    align-self: center;
  }
  .share-text {
    min-width: 200px;
    overflow-wrap: anywhere;
  }
  .share-actions {
    flex-wrap: wrap;
  }

  /* Narrow screens: each site is a card, so its status and buttons never scroll out of sight. */
  @media (max-width: 760px) {
    .sites,
    .sites tbody {
      display: block;
    }
    .sites thead {
      display: none;
    }
    .sites tr.site {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      align-items: center;
      grid-template-areas:
        "main main"
        "status points"
        "actions actions";
      gap: 8px;
      padding: 12px;
      border-bottom: 1px solid var(--line);
    }
    .sites tr.site.shared {
      border-bottom: 0;
      padding-bottom: 8px;
    }
    .sites tr.site > td {
      padding: 0;
      border: 0;
      background: none;
    }
    .sites .main {
      grid-area: main;
      min-width: 0;
    }
    .sites .points {
      grid-area: points;
    }
    .sites .status {
      grid-area: status;
    }
    .sites td.actions {
      grid-area: actions;
      white-space: normal;
    }
    .btns {
      flex-wrap: wrap;
      justify-content: flex-start;
    }
    .sites .share-row,
    .sites .share-row > td {
      display: block;
    }
    .sites .share-row {
      border-bottom: 1px solid var(--line);
    }
    .sites .share-row > td {
      padding: 0 12px 12px;
      border: 0;
    }
    .sites tbody tr:last-child {
      border-bottom: 0;
    }
  }
</style>
