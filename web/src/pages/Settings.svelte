<script lang="ts">
  import { api, getToken } from "../lib/api";
  import { app, attempt, forgetToken, toast } from "../lib/store.svelte";
  import { portableNote } from "../lib/installer";
  import { validateProxyUrl } from "../lib/validate";
  import Icon from "../ui/Icon.svelte";
  import UnsavedBar from "../ui/UnsavedBar.svelte";

  let openBrowser = $state(true);
  let proxy = $state("");
  let loadedFor = $state<object | null>(null);
  let errors = $state<{ downloadProxy?: string }>({});
  let saving = $state(false);
  let revealWarn = $state(false);

  // Fill the form once settings are available.
  $effect(() => {
    const s = app.settings;
    if (s && loadedFor !== s && !saving) {
      loadedFor = s;
      openBrowser = s.openBrowserOnStart;
      proxy = s.downloadProxy ?? "";
    }
  });

  const dirty = $derived(
    !!app.settings &&
      (openBrowser !== app.settings.openBrowserOnStart || proxy.trim() !== (app.settings.downloadProxy ?? "")),
  );

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (!app.settings) return;
    errors = { downloadProxy: validateProxyUrl(proxy) };
    if (errors.downloadProxy) {
      queueMicrotask(() => {
        const el = document.querySelector<HTMLElement>("#settings-form [aria-invalid='true']");
        el?.scrollIntoView({ block: "center" });
        el?.focus();
      });
      return;
    }
    saving = true;
    const res = await attempt(
      () => api.putSettings({ ...app.settings!, openBrowserOnStart: openBrowser, downloadProxy: proxy.trim() }),
      "Settings saved.",
    );
    saving = false;
    if (res) app.settings = res;
  }

  async function copyText(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast("success", `${what} copied.`);
    } catch {
      toast("error", "Could not copy to the clipboard in this browser context.");
    }
  }
  const dataDir = $derived(app.status?.homeDir ?? app.settings?.homeDir ?? "");

  /** Puts every field back to the saved settings. */
  function discard() {
    errors = {};
    loadedFor = null; // the effect above refills the form
  }

  // Sections and the one in view (for the side navigation).
  const SECTIONS = [
    { id: "set-sites", label: "Sites" },
    { id: "set-downloads", label: "Downloads" },
    { id: "set-startup", label: "Startup" },
    { id: "set-pc", label: "This PC" },
    { id: "set-access", label: "Access" },
  ];
  let current = $state("set-sites");
  function go(e: MouseEvent, id: string) {
    e.preventDefault(); // keep the #/settings route
    current = id;
    document.getElementById(id)?.scrollIntoView({ block: "start" });
  }
  // The highlighted section is the last one whose top is near the top of the page,
  // or the last section once the page is scrolled to the end.
  $effect(() => {
    const root = document.getElementById("main");
    if (!root) return;
    const onScroll = () => {
      const top = root.getBoundingClientRect().top;
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4) {
        current = SECTIONS[SECTIONS.length - 1].id;
        return;
      }
      let id = SECTIONS[0].id;
      for (const s of SECTIONS) {
        const el = document.getElementById(s.id);
        if (el && el.getBoundingClientRect().top - top <= 96) id = s.id;
      }
      current = id;
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => root.removeEventListener("scroll", onScroll);
  });

  async function copyToken() {
    const t = getToken();
    if (!t) return toast("error", "No token is stored in this browser.");
    try {
      await navigator.clipboard.writeText(t);
      toast("success", "Access token copied. Treat it like a password.");
    } catch {
      toast("error", "Could not copy to the clipboard in this browser context.");
    }
  }
</script>

<div class="layout">
  <nav class="subnav" aria-label="Settings sections">
    {#each SECTIONS as s (s.id)}
      <a href="#/settings" class:on={current === s.id} onclick={(e) => go(e, s.id)}>{s.label}</a>
    {/each}
  </nav>

  <div class="panes">
    <form id="settings-form" class="panes" onsubmit={save} novalidate>
      <section class="section-card" id="set-sites" aria-labelledby="h-sites">
        <header><h2 id="h-sites">Sites</h2><p>Addresses, ports, the hosts file, the site server and HTTPS are set on the Sites page.</p></header>
        <div class="body">
          <div><a class="btn" href="#/sites?addresses">Open address settings</a></div>
        </div>
      </section>

      <section class="section-card" id="set-downloads" aria-labelledby="h-downloads">
        <header><h2 id="h-downloads">Downloads</h2><p>How Zero2Dev reaches the internet when it installs runtimes.</p></header>
        <div class="body">
          <div class="field">
            <label>
              <span class="label">Download proxy (optional)</span>
              <input type="text" class="mono" bind:value={proxy} aria-invalid={!!errors.downloadProxy} aria-describedby="proxy-help" placeholder="http://proxy.company.com:8080" spellcheck="false" autocomplete="off" />
            </label>
            {#if errors.downloadProxy}<span class="err">{errors.downloadProxy}</span>{:else}<span class="hint" id="proxy-help">Empty uses the HTTP_PROXY and HTTPS_PROXY environment variables. Zero2Dev does not read the Windows proxy setting, so company networks often need this.</span>{/if}
          </div>
        </div>
      </section>

      <section class="section-card" id="set-startup" aria-labelledby="h-startup">
        <header><h2 id="h-startup">Startup</h2></header>
        <div class="body">
          <div class="switch-line">
            <label for="open-browser" class="grow"><span class="label">Open this dashboard when Zero2Dev starts</span>
              <span class="hint">Opens your browser on the dashboard each time zero2dev.exe starts.</span></label>
            <input id="open-browser" type="checkbox" role="switch" class="switch" bind:checked={openBrowser} />
          </div>
        </div>
      </section>
    </form>

    <section class="section-card" id="set-pc" aria-labelledby="h-pc">
      <header><h2 id="h-pc">This PC</h2>{#if app.status?.portable}<span class="badge accent">portable</span>{/if}</header>
      <div class="body">
        <div class="field">
          <span class="label" id="dd-l">Data folder</span>
          <div class="row">
            <code class="dir grow" aria-labelledby="dd-l" data-testid="data-folder">{dataDir || "-"}</code>
            <button class="btn sm" type="button" onclick={() => copyText(dataDir, "Data folder path")} disabled={!dataDir}><Icon name="copy" size={14} /> Copy</button>
          </div>
          <span class="hint" data-testid="portable-note">{portableNote(app.status?.homeSource)}</span>
        </div>
        <dl class="facts">
          <div><dt>Version</dt><dd class="mono">{app.status?.version ?? "-"}</dd></div>
          <div><dt>API port</dt><dd class="mono">{app.settings?.apiPort ?? "-"}</dd></div>
          {#if app.status?.exeDir}<div class="wide"><dt>Program folder</dt><dd class="mono">{app.status.exeDir}</dd></div>{/if}
        </dl>
        <span class="hint">The API port is set with the <code>ZERO2DEV_PORT</code> environment variable before Zero2Dev starts.</span>
      </div>
    </section>

    <section class="section-card" id="set-access" aria-labelledby="h-access">
      <header><h2 id="h-access">Access</h2><p>The token this browser uses to talk to Zero2Dev.</p></header>
      <div class="body">
        <div class="row wrap">
          <button class="btn" type="button" onclick={copyToken}><Icon name="copy" /> Copy access token</button>
          <span class="hint">Anyone with the token can start programs on this PC through Zero2Dev. Do not paste it into chats, tickets or screenshots.</span>
        </div>
        <div class="danger-zone">
          <div class="grow">
            <div class="label">Sign out of this browser</div>
            <span class="hint">Forgets the token here. You will need the link Zero2Dev prints when it starts.</span>
          </div>
          {#if !revealWarn}
            <button class="btn danger" type="button" onclick={() => (revealWarn = true)} aria-label="Sign out of this browser">Sign out</button>
          {:else}
            <button class="btn danger solid" type="button" onclick={forgetToken}>Forget token</button>
            <button class="btn" type="button" onclick={() => (revealWarn = false)}>Cancel</button>
          {/if}
        </div>
      </div>
    </section>

    {#if dirty}
      <UnsavedBar formId="settings-form" {saving} ondiscard={discard} />
    {/if}
  </div>
</div>

<style>
  .layout {
    display: grid;
    grid-template-columns: 170px minmax(0, 760px);
    gap: 24px;
    align-items: start;
  }
  .subnav {
    position: sticky;
    top: 0;
    display: grid;
    gap: 2px;
  }
  .subnav a {
    padding: 7px 10px;
    border-radius: var(--radius);
    color: var(--muted);
    text-decoration: none;
    font-size: 14px;
  }
  .subnav a:hover {
    background: var(--surface-2);
    color: var(--text);
  }
  .subnav a.on {
    background: var(--accent-soft);
    color: var(--accent-text);
    font-weight: 600;
  }
  .panes {
    display: grid;
    gap: 16px;
    min-width: 0;
  }
  .section-card {
    scroll-margin-top: 8px;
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
  .facts {
    margin: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
    gap: 10px 18px;
  }
  .facts .wide {
    grid-column: 1 / -1;
  }
  dt {
    font-size: 12px;
    color: var(--muted);
    font-weight: 600;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .dir {
    padding: 6px 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--sunken);
    overflow-wrap: anywhere;
  }
  .danger-zone {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    padding: 12px 14px;
    border: 1px solid var(--bad-soft);
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--bad-soft) 40%, transparent);
  }
  .danger-zone .grow {
    display: grid;
    gap: 2px;
    flex: 1 1 240px;
  }
  @media (max-width: 900px) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
    }
    .subnav {
      position: static;
      display: flex;
      overflow-x: auto;
      gap: 4px;
      border-bottom: 1px solid var(--line);
      padding-bottom: 6px;
    }
    .subnav a {
      white-space: nowrap;
    }
  }
</style>
