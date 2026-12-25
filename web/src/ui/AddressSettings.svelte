<script lang="ts">
  // Everything about the addresses of sites, opened from the Sites page: the ports (as a style of address), the
  // ending new sites get, the hosts file, the user's own domain, and under Advanced the site server and HTTPS trust.
  import { api } from "../lib/api"
  import { caRootPath } from "../lib/installer"
  import { defaultEnding, nginxCaPath, portStyle, serverLabel, siteServer, siteUrl, type PortStyle } from "../lib/sites"
  import { app, errMessage, hostsSignal, toast } from "../lib/store.svelte"
  import type { HostsStatus, PortsView, SiteServer } from "../lib/types"
  import { hasErrors, parsePort, validateSettings, type SettingsField } from "../lib/validate"
  import DomainConnector from "./DomainConnector.svelte"
  import Icon from "./Icon.svelte"
  import KindIcon from "./KindIcon.svelte"
  import Modal from "./Modal.svelte"

  type Props = {
    onclose: () => void;
    /** Open at one part: the hosts file ("Add the line"), the user's own domain (Share, "My domain"), or the site
     *  server under Advanced ("use nginx instead"). */
    part?: "hosts" | "server" | "domain";
  };
  let { onclose, part }: Props = $props();

  // That part is scrolled into view and has the focus; without one the dialog starts at the top as every other.
  let hostsPart = $state<HTMLElement>();
  let serverPart = $state<HTMLElement>();
  let domainPart = $state<HTMLElement>();
  $effect(() => {
    const el = part === "hosts" ? hostsPart : part === "server" ? serverPart : part === "domain" ? domainPart : undefined;
    if (!el) return;
    el.scrollIntoView({ block: "start" });
    // never on a button that removes something
    el.querySelector<HTMLElement>('input[type="password"], button:not(:disabled, .danger), input:checked, input[type="checkbox"]')?.focus({ preventScroll: true });
  });

  let style = $state<PortStyle>("default");
  let httpPort = $state("8080");
  let httpsPort = $state("8443");
  let endingPick = $state<"localhost" | "test" | "other">("localhost");
  let otherEnding = $state("");
  let server = $state<SiteServer>("caddy");
  let trustCA = $state(false);
  let filled = $state(false);
  let errors = $state<Partial<Record<SettingsField, string>>>({});
  let saving = $state(false);

  // Filled once, when the settings are there.
  $effect(() => {
    const s = app.settings;
    if (!s || filled) return;
    filled = true;
    httpPort = String(s.proxyHttpPort);
    httpsPort = String(s.proxyHttpsPort);
    style = portStyle(s.proxyHttpPort, s.proxyHttpsPort);
    const e = defaultEnding(s.domainSuffix);
    endingPick = e === "localhost" || e === "test" ? e : "other";
    otherEnding = endingPick === "other" ? e : "";
    server = siteServer(s);
    trustCA = s.trustLocalCA ?? false;
  });

  const ending = $derived(endingPick === "other" ? otherEnding.trim().replace(/^\./, "").toLowerCase() : endingPick);
  // The hosts file acts at once. With nothing else changed there is nothing to save or to cancel.
  const changed = $derived.by(() => {
    const s = app.settings;
    if (!s || !filled) return false;
    return (
      ending !== defaultEnding(s.domainSuffix) ||
      parsePort(httpPort) !== s.proxyHttpPort ||
      parsePort(httpsPort) !== s.proxyHttpsPort ||
      server !== siteServer(s) ||
      trustCA !== (s.trustLocalCA ?? false)
    );
  });
  // The hosts file acts at once. With nothing else changed there is nothing to save or to cancel.
  const changed = $derived.by(() => {
    const s = app.settings;
    if (!s || !filled) return false;
    return (
      ending !== defaultEnding(s.domainSuffix) ||
      parsePort(httpPort) !== s.proxyHttpPort ||
      parsePort(httpsPort) !== s.proxyHttpsPort ||
      server !== siteServer(s) ||
      trustCA !== (s.trustLocalCA ?? false)
    );
  });
  const sample = $derived(`shop.${ending || "localhost"}`);

  // ---- ports 80 and 443: asked who holds them before they can be saved ----
  let std = $state<PortsView | null>(null);
  let stdBusy = $state(false);
  let stdError = $state("");
  const savedStandard = $derived(!!app.settings && portStyle(app.settings.proxyHttpPort, app.settings.proxyHttpsPort) === "standard");
  const needsCheck = $derived(!savedStandard && parsePort(httpPort) === 80 && parsePort(httpsPort) === 443);
  const blocked = $derived(needsCheck && (stdBusy || !std?.ready));
  let checkId = 0;
  async function check() {
    const id = ++checkId;
    std = null;
    stdBusy = true;
    stdError = "";
    try {
      const report = await api.checkPorts(80, 443);
      if (id === checkId) std = report;
    } catch (err) {
      if (id === checkId) stdError = errMessage(err);
    } finally {
      if (id === checkId) stdBusy = false;
    }
  }
  $effect(() => {
    if (needsCheck) void check();
    else {
      checkId++;
      std = null;
      stdBusy = false;
      stdError = "";
    }
  });
  function pick(v: PortStyle) {
    style = v;
    if (v === "default") [httpPort, httpsPort] = ["8080", "8443"];
    if (v === "standard") [httpPort, httpsPort] = ["80", "443"];
  }

  // ---- the hosts file: acts at once, not with Save ----
  let hosts = $state<HostsStatus | null>(app.hosts);
  let hosts = $state<HostsStatus | null>(app.hosts);
  let hostsBusy = $state(false);
  let hostsError = $state("");
  let hostsActionError = $state("");
  async function loadHosts() {
    try {
      hosts = await api.getHosts();
      hostsError = "";
    } catch (err) {
      hosts = null;
      hostsError = errMessage(err);
    }
  }
  $effect(() => {
    void hostsSignal.n; // read again on every hosts.changed
    void loadHosts();
  });
  async function turnHosts(on: boolean) {
    hostsBusy = true;
    hostsActionError = "";
    try {
      hosts = await (on ? api.enableHosts() : api.disableHosts());
      toast("success", on ? "The hosts file now has your site domains." : "The hosts file is as it was.");
    } catch (err) {
      hostsActionError = errMessage(err);
      void loadHosts();
    } finally {
      hostsBusy = false;
    }
  }

  // ---- HTTPS ----
  const dataDir = $derived(app.status?.homeDir ?? app.settings?.homeDir ?? "");
  const rootCert = $derived(dataDir ? caRootPath(dataDir) : "<data folder>\\caddy\\data\\caddy\\pki\\authorities\\local\\root.crt");
  const nginxCert = $derived(dataDir ? nginxCaPath(dataDir) : "<data folder>\\nginx\\certs\\ca.crt");
  const switching = $derived(!!app.settings && server !== siteServer(app.settings));
  async function copyText(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast("success", `${what} copied.`);
    } catch {
      toast("error", "Could not copy to the clipboard in this browser context.");
    }
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (!app.settings || blocked) return;
    const hp = parsePort(httpPort);
    const sp = parsePort(httpsPort);
    errors = validateSettings({ domainSuffix: ending, proxyHttpPort: Number.isNaN(hp) ? -1 : hp, proxyHttpsPort: Number.isNaN(sp) ? -1 : sp });
    if (hasErrors(errors)) return;
    saving = true;
    try {
      app.settings = await api.putSettings({ ...app.settings, domainSuffix: ending, proxyHttpPort: hp, proxyHttpsPort: sp, trustLocalCA: trustCA, siteServer: server });
      toast("success", "Address settings saved.");
      onclose();
    } catch (err) {
      toast("error", errMessage(err));
    } finally {
      saving = false;
    }
  }
</script>

<Modal title="Address settings" {onclose}>
  <form id="address-form" class="dlg-body parts" onsubmit={save} novalidate data-testid="address-settings">
    <fieldset class="part" data-testid="std-ports">
      <legend>How site addresses look</legend>
      {#each [
        { v: "standard" as const, title: "Without a port number", url: siteUrl(sample, false, 80, 443), hint: "Ports 80 and 443. They have to be free; no administrator rights are needed." },
        { v: "default" as const, title: "With a port number", url: siteUrl(sample, false, 8080, 8443), hint: "Ports 8080 and 8443. Works beside another web server." },
        { v: "custom" as const, title: "Custom ports", url: "", hint: "Choose the two numbers yourself." },
      ] as o (o.v)}
        <label class="opt" class:on={style === o.v}>
          <input type="radio" name="port-style" value={o.v} checked={style === o.v} onchange={() => pick(o.v)} />
          <span><b>{o.title}</b>{#if o.url}<span class="mono small">{o.url}</span>{/if}<span class="muted small">{o.hint}</span></span>
        </label>
      {/each}

      {#if style === "custom"}
        <div class="grid2">
          <div class="field"><label>
            <span class="label">HTTP port</span>
            <input type="text" inputmode="numeric" class="mono" bind:value={httpPort} aria-invalid={!!errors.proxyHttpPort} /></label>
            {#if errors.proxyHttpPort}<span class="err">{errors.proxyHttpPort}</span>{/if}
          </div>
          <div class="field"><label>
            <span class="label">HTTPS port</span>
            <input type="text" inputmode="numeric" class="mono" bind:value={httpsPort} aria-invalid={!!errors.proxyHttpsPort} /></label>
            {#if errors.proxyHttpsPort}<span class="err">{errors.proxyHttpsPort}</span>{/if}
          </div>
        </div>
      {/if}

      {#if needsCheck}
        {#if stdBusy}<p class="hint"><span class="spin" aria-hidden="true"></span> Checking ports 80 and 443...</p>{/if}
        {#if stdError}<span class="err">{stdError}</span>{/if}
        {#if std}
          <ul class="portlist" data-testid="std-ports-report">
            {#each std.ports as p (p.port)}
              <li class:bad={!p.usable}>
                <Icon name={p.usable ? "check" : "alert"} size={14} />
                <div class="stack-s">
                  <span><b>Port {p.port}</b>: {p.usable ? (p.free ? "free" : "held by Zero2Dev's own site server, which is fine") : p.reserved ? "kept back by Windows" : "in use"}</span>
                  {#each p.holders.filter((h) => !h.ours) as h (h.pid)}
                    <span class="small" data-testid="std-ports-holder">{h.name} (process {h.pid}){h.path ? " " + h.path : ""}</span>
                  {/each}
                  {#each p.advice as a (a)}<span class="small muted">{a}</span>{/each}
                </div>
              </li>
            {/each}
          </ul>
        {/if}
        {#if std?.ready}
          <span class="hint" data-testid="std-ports-ready">Both ports can be used. Press Save to apply them.</span>
        {:else if !stdBusy}
          <div><button class="btn sm" type="button" onclick={check} data-testid="std-ports-check">Check again</button></div>
        {/if}
      {/if}
    </fieldset>

    <fieldset class="part" data-testid="group-domains">
      <legend>Ending for new sites</legend>
      <div class="row wrap">
        {#each [["localhost", ".localhost", "Works with no setup"], ["test", ".test", "Uses the hosts file"], ["other", "Other", "Your own ending"]] as const as [v, title, hint] (v)}
          <label class="opt grow" class:on={endingPick === v}>
            <input type="radio" name="default-ending" value={v} bind:group={endingPick} />
            <span><b>{title}</b><span class="muted small">{hint}</span></span>
          </label>
        {/each}
      </div>
      {#if endingPick === "other"}
        <input type="text" class="mono" aria-label="Other ending" bind:value={otherEnding} aria-invalid={!!errors.domainSuffix} placeholder="Ending, for example lan" spellcheck="false" autocapitalize="off" />
      {/if}
      {#if errors.domainSuffix}<span class="err">{errors.domainSuffix}</span>{:else}<span class="hint">Only what a new site starts with. Each site can use any ending.</span>{/if}
    </fieldset>

    <fieldset class="part" bind:this={hostsPart} data-testid="hosts-card">
    <fieldset class="part" bind:this={hostsPart} data-testid="hosts-card">
      <legend>Domains outside .localhost</legend>
      {#if hosts && !hosts.supported}
        <p class="muted small">The hosts file can only be changed on Windows.</p>
      {:else if hosts?.enabled}
        <div class="notice ok" data-testid="hosts-on">
          <Icon name="circleCheck" />
          <div class="stack-s">
            <span><b>On.</b> {hosts.entries.length ? "These lines are in the hosts file:" : "No site needs a line right now."}</span>
            {#if hosts.entries.length}<ul class="plain mono small" data-testid="hosts-entries">{#each hosts.entries as e (e)}<li>127.0.0.1 {e}</li>{/each}</ul>{/if}
          </div>
        </div>
        <div><button class="btn sm" type="button" onclick={() => turnHosts(false)} disabled={hostsBusy} data-testid="hosts-off">Turn off and undo</button></div>
        <span class="hint">Takes the lines out and gives back the permission. Applies at once; Windows asks for administrator rights again.</span>
        {#if !hosts.writable}
          <div><button class="btn sm" type="button" onclick={() => turnHosts(true)} disabled={hostsBusy}>Restore write access</button></div>
        {/if}
      {:else}
        <p class="small">A domain such as <code>shop.test</code> only opens when the Windows hosts file says it is this PC. Zero2Dev can write those lines for you.</p>
        <div><button class="btn sm" type="button" onclick={() => turnHosts(true)} disabled={hostsBusy || !hosts} data-testid="hosts-on-btn">Turn on</button></div>
        <span class="hint">Applies at once, with one Windows prompt. {#if hosts?.wanted?.length}Needed now by {hosts.wanted.join(", ")}.{:else}No site needs it yet.{/if}</span>
      {/if}
      {#if hosts?.problem}<span class="err" data-testid="hosts-problem">{hosts.problem}</span>{/if}
      {#if hostsActionError}<span class="err" data-testid="hosts-action-error">{hostsActionError}</span>{/if}
      {#if hostsError}<span class="err" data-testid="hosts-error">{hostsError}</span>{/if}
      <details class="more" data-testid="hosts-explain">
        <summary>What does this change on my PC?</summary>
        <div class="stack-s small">
          <p>Turning it on shows <b>one</b> Windows prompt for administrator rights. It gives your Windows user permission to change this one file (<code class="path-inline">{hosts?.path ?? "C:\\Windows\\System32\\drivers\\etc\\hosts"}</code>), nothing else; Zero2Dev needs no administrator rights after that.</p>
          <p>Zero2Dev writes one line per switched-on site, inside a block it marks itself, and never touches anything outside it. The file as it was before is kept in <code class="path-inline">{hosts?.backup || "<data folder>\\config\\hosts.backup"}</code>. <b>Undo</b> removes the lines and takes the permission back.</p>
          <p>Firefox with "DNS over HTTPS" set to maximum protection can skip the hosts file; Chrome and Edge use it.</p>
        </div>
      </details>
    </fieldset>

    {#if app.connector}
      <fieldset class="part" bind:this={domainPart} data-later data-testid="domain-card">
        <legend>Your domain (Cloudflare)</legend>
        <DomainConnector connector={app.connector} />
      </fieldset>
    {/if}

    <details class="more part" open={part === "server"} bind:this={serverPart} data-testid="address-advanced">
      <summary>Advanced: site server and HTTPS</summary>
      <div class="adv">
        <fieldset class="server-pick" data-testid="group-server">
          <legend>Site server</legend>
          <div class="row wrap">
            {#each ["caddy", "nginx"] as const as k (k)}
              <label class="opt grow" class:on={server === k}>
                <input type="radio" name="site-server" value={k} bind:group={server} />
                <KindIcon kind={k} size={18} />
                <span><b>{serverLabel(k)}</b><span class="muted small">{k === "caddy" ? "Default. Built-in local HTTPS." : "Uses an installed nginx runtime."}</span></span>
              </label>
            {/each}
          </div>
          {#if switching}
            <span class="hint" data-testid="server-switch-hint">On save, a running {serverLabel(siteServer(app.settings))} service is stopped and {serverLabel(server)} is started in its place. Both use the same ports, so only one can run.</span>
          {/if}
        </fieldset>

        <div class="stack-s" data-testid="group-https">
          <h3>HTTPS</h3>
          {#if server === "nginx"}
            <div class="small stack-s" data-testid="nginx-ca">
              <span>For nginx, Zero2Dev creates its own local certificate authority and one certificate for every HTTPS site. Nothing is added to the Windows certificate store: to open HTTPS sites without a warning, trust <code class="path-inline">{nginxCert}</code> yourself.</span>
            </div>
          {:else}
            <div class="switch-line">
              <label for="trust-ca" class="grow"><span class="label">Let Caddy trust its local certificate authority</span>
                <span class="hint">Adds Caddy's certificate authority to Windows, so local HTTPS sites open without a warning.</span></label>
              <input id="trust-ca" type="checkbox" role="switch" class="switch" bind:checked={trustCA} />
            </div>
            {#if trustCA}
              <div class="notice warn" id="ca-warn">
                <Icon name="alert" />
                <span>On save, Caddy changes the Windows certificate store, and Windows may show a security prompt. Turn this off again to leave Windows untouched.</span>
              </div>
            {:else}
              <details class="more">
                <summary>Browsers warn about the certificate? <span class="linkish">How to trust it yourself</span></summary>
                <p class="small">Import this certificate into "Trusted Root Certification Authorities", or keep clicking through the warning:</p>
                <div class="row">
                  <code class="dir grow">{rootCert}</code>
                  <button class="btn sm" type="button" onclick={() => copyText(rootCert, "Certificate path")}><Icon name="copy" size={14} /> Copy path</button>
                </div>
              </details>
            {/if}
          {/if}
        </div>
      </div>
    </details>
  </form>
  {#snippet footer()}
    <button class="btn" type="button" onclick={onclose}>{changed ? "Cancel" : "Close"}</button>
    <button class="btn primary" type="submit" form="address-form" disabled={saving || blocked || !changed} title={blocked ? "Ports 80 and 443 cannot be used yet" : changed ? undefined : "Nothing has changed"}>Save</button>
    <button class="btn" type="button" onclick={onclose}>{changed ? "Cancel" : "Close"}</button>
    <button class="btn primary" type="submit" form="address-form" disabled={saving || blocked || !changed} title={blocked ? "Ports 80 and 443 cannot be used yet" : changed ? undefined : "Nothing has changed"}>Save</button>
  {/snippet}
</Modal>

<style>
  .parts {
    display: grid;
  }
  .part {
    display: grid;
    gap: 8px;
    min-width: 0;
    margin: 0;
    padding: 14px 0;
    border: 0;
    border-top: 1px solid var(--line);
  }
  .part:first-child {
    padding-top: 0;
    border-top: 0;
  }
  legend,
  h3,
  details.part > summary {
    margin: 0;
    padding: 0;
    font-size: 14px;
    font-weight: 600;
  }
  /* a floated legend is an ordinary child, so it takes part in the grid and its gap */
  legend {
    float: left;
    width: 100%;
  }
  p {
    margin: 0;
  }
  .opt {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    cursor: pointer;
  }
  .opt.on {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .opt > input {
    flex: none;
  }
  .opt > span:last-child {
    display: grid;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .row:has(> .opt) {
    align-items: stretch;
  }
  .row:has(> .opt) {
    align-items: stretch;
  }
  .row > .opt.grow {
    flex: 1 1 140px;
  }
  .portlist,
  .plain {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 6px;
  }
  .portlist li {
    display: flex;
    gap: 8px;
    align-items: flex-start;
  }
  .portlist li > :global(svg) {
    flex: none;
    margin-top: 4px;
  }
  .portlist li > :global(svg) {
    flex: none;
    margin-top: 4px;
  }
  .stack-s {
    display: grid;
    gap: 6px;
    min-width: 0;
  }
  .path-inline {
    overflow-wrap: anywhere;
  }
  .more > summary {
    cursor: pointer;
    color: var(--muted);
  }
  details.part > summary {
    color: var(--text);
  }
  .more > :not(summary) {
    margin-top: 8px;
  }
  .adv {
    display: grid;
    gap: 14px;
  }
  .server-pick {
    border: 0;
    margin: 0;
    padding: 0;
    min-width: 0;
    display: grid;
    gap: 8px;
  }
  .switch-line {
    display: flex;
    align-items: flex-start;
    gap: 12px;
  }
  .switch-line label {
    display: grid;
    gap: 3px;
    cursor: pointer;
  }
  .dir {
    padding: 6px 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--sunken);
    overflow-wrap: anywhere;
  }
</style>
