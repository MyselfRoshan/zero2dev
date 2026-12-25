<script lang="ts">
  import { onMount } from "svelte";
  import { app, crashes, dismissed, forgetToken, lists, retryConnection, startApp } from "./lib/store.svelte";
  import { NAV, NAV_ITEMS } from "./lib/nav";
  import { router } from "./lib/router.svelte";
  import CommandPalette from "./ui/CommandPalette.svelte";
  import Icon from "./ui/Icon.svelte";
  import NewMenu from "./ui/NewMenu.svelte";
  import ThemeToggle from "./ui/ThemeToggle.svelte";
  import Toasts from "./ui/Toasts.svelte";
  import SnapshotOffer from "./ui/SnapshotOffer.svelte";
  import FirstRun from "./pages/FirstRun.svelte";
  import Dashboard from "./pages/Dashboard.svelte";
  import Services from "./pages/Services.svelte";
  import ServiceDetail from "./pages/ServiceDetail.svelte";
  import ServiceEditor from "./pages/ServiceEditor.svelte";
  import Projects from "./pages/Projects.svelte";
  import ProjectForm from "./pages/ProjectForm.svelte";
  import ProjectSnapshots from "./pages/ProjectSnapshots.svelte";
  import CreateProject from "./pages/CreateProject.svelte";
  import ImportProject from "./pages/ImportProject.svelte";
  import Migrate from "./pages/Migrate.svelte";
  import Runtimes from "./pages/Runtimes.svelte";
  import Sites from "./pages/Sites.svelte";
  import Environment from "./pages/Environment.svelte";
  import Logs from "./pages/Logs.svelte";
  import Settings from "./pages/Settings.svelte";
  import Help from "./pages/Help.svelte";
  import TourGuide from "./ui/TourGuide.svelte";
  import ConfirmDialog from "./ui/ConfirmDialog.svelte";
  import { quitDaemon } from "./lib/store.svelte";
  let quitting = $state(false);
  let quitBusy = $state(false);
  const runningNames = $derived(lists.services.filter((s) => s.state === "running" || s.state === "starting").map((s) => s.name));
  async function confirmQuit() {
    quitBusy = true;
    await quitDaemon();
    quitBusy = false;
    quitting = false;
  }

  onMount(startApp);

  const section = $derived(
    router.route.name.startsWith("service")
      ? "services"
      : router.route.name.startsWith("project") || router.route.name === "create"
        ? "projects"
        : router.route.name,
  );
  const title = $derived.by(() => {
    const r = router.route;
    if (r.name === "service") return lists.services.find((s) => s.id === r.id)?.name ?? "Service";
    if (r.name === "serviceNew") return "New service";
    if (r.name === "serviceEdit") return `Edit ${lists.services.find((s) => s.id === r.id)?.name ?? "service"}`;
    if (r.name === "projectNew") return "New project";
    if (r.name === "projectImport") return "Import project";
    if (r.name === "create") return "Create a project";
    if (r.name === "projectEdit") return `Edit ${lists.projects.find((p) => p.id === r.id)?.name ?? "project"}`;
    if (r.name === "projectSnapshots") return `Snapshots of ${lists.projects.find((p) => p.id === r.id)?.name ?? "project"}`;
    return NAV_ITEMS.find((n) => n.name === r.name)?.label ?? "";
  });
  /** The list a page belongs to, shown before its title as the way back. */
  const parent = $derived(section === router.route.name ? undefined : NAV_ITEMS.find((n) => n.name === section));
  $effect(() => {
    document.title = `${title} - Zero2Dev`;
  });

  const running = $derived(lists.services.filter((s) => s.state === "running").length);
  /** Services that crashed or failed and were neither started again nor dismissed: a badge on the Services link. */
  const trouble = $derived(
    new Set([...Object.keys(crashes), ...lists.services.filter((s) => s.state === "failed" && !dismissed[s.id]).map((s) => s.id)]).size,
  );

  // Ctrl+K (Cmd+K on a Mac) opens the search from anywhere, except over another dialog.
  let searching = $state(false);
  const searchKey = /Mac/.test(navigator.platform) ? "\u2318 K" : "Ctrl K";
  function onKey(e: KeyboardEvent) {
    if (e.key.toLowerCase() !== "k" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    if (app.stopped || app.phase !== "ready") return;
    e.preventDefault(); // the browser's own Ctrl+K searches the web
    if (searching) searching = false;
    else if (!document.querySelector("dialog[open]")) searching = true;
  }
  const connLabel = $derived(
    app.conn === "unauthorized" ? "Unauthorized" : app.conn === "offline" ? "Daemon offline" : app.stream === "open" ? "Connected" : "Connecting",
  );
  const connClass = $derived(app.conn === "online" && app.stream === "open" ? "ok" : app.conn === "online" ? "warn" : "bad");
</script>

<svelte:window onkeydown={onKey} />

{#if app.stopped}
  <main class="stopped" aria-labelledby="stopped-h">
    <div class="stopped-card">
      <svg width="40" height="40" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="var(--text)" /><path d="M9 10h9l-9 12h14" fill="none" stroke="var(--bg)" stroke-width="3" stroke-linecap="square" /></svg>
      <h1 id="stopped-h">Zero2Dev has stopped</h1>
      <p>Your services were stopped cleanly. Start <b>zero2dev.exe</b> again to continue; this page reconnects when you open the link it opens.</p>
      <p class="muted small">You can close this tab.</p>
    </div>
  </main>
{:else if app.phase === "notoken"}
  <FirstRun />
{:else}
  <div class="shell">
    <aside class="side">
      <a class="brand" href="#/dashboard" aria-label="Zero2Dev home">
        <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="var(--text)" /><path d="M9 10h9l-9 12h14" fill="none" stroke="var(--bg)" stroke-width="3" stroke-linecap="square" /></svg>
        <span class="word">zero<b>2</b>dev</span>
      </a>
      <nav aria-label="Main">
        {#each NAV as g (g.id)}
          <div class="group {g.id}">
            {#if g.title}<span class="group-t">{g.title}</span>{/if}
            {#each g.items as n (n.name)}
              <a href={n.href} class="nav" aria-current={section === n.name ? "page" : undefined} data-tour="nav-{n.name}" aria-label={n.label} title={n.label}>
                <Icon name={n.icon} />
                <span>{n.label}</span>
                {#if n.name === "services" && trouble > 0}<span class="count crash" data-testid="crash-count" aria-label="{trouble} failed">{trouble}</span>
                {:else if n.name === "services" && running > 0}<span class="count" aria-label="{running} running">{running}</span>{/if}
              </a>
            {/each}
          </div>
        {/each}
      </nav>
      <div class="foot">
        <div class="conn {connClass}" role="status" title="{connLabel}{app.status ? `, version ${app.status.version}` : ''}">
          <span class="pip"></span>
          <div>
            <div class="conn-l">{connLabel}</div>
            <div class="conn-s mono">{app.status ? `v${app.status.version}` : "127.0.0.1"}</div>
          </div>
        </div>
        <button class="quit" type="button" onclick={() => (quitting = true)} title="Quit Zero2Dev: stops all services and closes it" aria-label="Quit Zero2Dev"><Icon name="power" /></button>
      </div>
    </aside>

    <div class="main">
      <header class="top">
        <div class="where">
          {#if parent}<a class="parent" href={parent.href}>{parent.label}</a><span class="sep" aria-hidden="true">/</span>{/if}
          <h1 title={title}>{title}</h1>
        </div>
        <button class="search" type="button" onclick={() => (searching = true)} aria-label="Search or run a command" aria-haspopup="dialog" aria-keyshortcuts="Control+K" data-testid="palette-button">
          <Icon name="search" /><span class="ph">Search or run a command</span><kbd>{searchKey}</kbd>
        </button>
        <NewMenu />
        <ThemeToggle />
      </header>

      {#if app.conn !== "online"}
        <div class="banner bad" role="alert">
          <Icon name="alert" />
          <span class="grow">
            {#if app.conn === "unauthorized"}
              Unauthorized. The saved access token was rejected. Open the link printed by the daemon again, or enter the token.
            {:else}
              Daemon offline. The UI cannot reach Zero2Dev on this machine, so the lists below may be out of date.
            {/if}
          </span>
          <button class="btn sm" onclick={retryConnection}>Retry</button>
          {#if app.conn === "unauthorized"}<button class="btn sm" onclick={forgetToken}>Enter token</button>{/if}
        </div>
      {/if}

      <main class="content" id="main" tabindex="-1">
        {#key "id" in router.route ? `${router.route.name}:${router.route.id}` : router.route.name}
          {#if router.route.name === "dashboard"}
            <Dashboard />
          {:else if router.route.name === "services"}
            <Services />
          {:else if router.route.name === "service"}
            <ServiceDetail id={router.route.id} />
          {:else if router.route.name === "serviceNew"}
            <ServiceEditor />
          {:else if router.route.name === "serviceEdit"}
            <ServiceEditor id={router.route.id} />
          {:else if router.route.name === "projects"}
            <Projects />
          {:else if router.route.name === "projectNew"}
            <ProjectForm />
          {:else if router.route.name === "projectImport"}
            <ImportProject />
          {:else if router.route.name === "projectEdit"}
            <ProjectForm id={router.route.id} />
          {:else if router.route.name === "projectSnapshots"}
            <ProjectSnapshots id={router.route.id} />
          {:else if router.route.name === "create"}
            <CreateProject />
          {:else if router.route.name === "migrate"}
            <Migrate />
          {:else if router.route.name === "runtimes"}
            <Runtimes />
          {:else if router.route.name === "sites"}
            <Sites />
          {:else if router.route.name === "environment"}
            <Environment />
          {:else if router.route.name === "logs"}
            <Logs />
          {:else if router.route.name === "settings"}
            <Settings />
          {:else if router.route.name === "help"}
            <Help />
          {/if}
        {/key}
      </main>
    </div>
  </div>
{/if}
<Toasts />
<SnapshotOffer />
{#if searching && !app.stopped && app.phase === "ready"}<CommandPalette onclose={() => (searching = false)} onquit={() => (quitting = true)} />{/if}
{#if !app.stopped && app.phase === "ready"}<TourGuide />{/if}
{#if quitting}
  <ConfirmDialog
    title="Quit Zero2Dev?"
    message={runningNames.length
      ? `This stops ${runningNames.length === 1 ? "the running service" : `the ${runningNames.length} running services`} (${runningNames.join(", ")}) and closes Zero2Dev. Start zero2dev.exe again to come back.`
      : "This closes Zero2Dev. Start zero2dev.exe again to come back."}
    confirmLabel="Quit Zero2Dev"
    busy={quitBusy}
    onconfirm={confirmQuit}
    oncancel={() => (quitting = false)}
  />
{/if}

<style>
  .shell {
    display: grid;
    grid-template-columns: var(--sidebar) 1fr;
    height: 100%;
  }
  .side {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 16px 8px;
    background: var(--surface);
    border-right: 1px solid var(--line);
    min-height: 0;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 16px;
    color: var(--text);
    text-decoration: none;
  }
  .word {
    font-family: var(--mono);
    font-size: 16px;
    font-weight: 600;
    letter-spacing: -0.02em;
  }
  .word b {
    color: var(--accent-text);
    font-weight: 600;
  }
  /* Daily pages on top, set-up in the middle, the program itself at the bottom. */
  nav {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 16px;
    min-height: 0;
    overflow-y: auto;
    scrollbar-width: thin;
  }
  .group {
    display: grid;
    gap: 4px;
  }
  .group.app {
    margin-top: auto;
  }
  .group-t {
    padding: 0 16px;
    color: var(--muted);
    font-size: 12px;
    line-height: 20px;
  }
  .nav {
    position: relative;
    display: flex;
    align-items: center;
    gap: 10px;
    height: 40px;
    padding: 0 16px;
    border-radius: var(--radius-lg);
    color: var(--text);
    text-decoration: none;
    font-weight: 400;
    transition:
      color var(--motion-mid) var(--ease-in-out),
      background var(--motion-mid) var(--ease-in-out);
  }
  .nav:hover {
    background: var(--fill);
    color: var(--text);
    text-decoration: none;
  }
  .nav[aria-current="page"] {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .count {
    margin-left: auto;
    min-width: 20px;
    padding: 0 6px;
    border-radius: 100px;
    background: var(--ok-soft);
    box-shadow: inset 0 0 0 1px var(--ok-border);
    color: var(--ok);
    font-size: 12px;
    line-height: 20px;
    text-align: center;
  }
  .count.crash {
    background: var(--bad-solid);
    box-shadow: none;
    color: var(--bad-ink);
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 8px 0 16px;
    border-top: 1px solid var(--line);
  }
  .conn {
    display: flex;
    flex: 1;
    gap: 12px;
    align-items: center;
    min-width: 0;
  }
  .quit {
    display: grid;
    flex: none;
    place-items: center;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--muted);
    cursor: pointer;
  }
  .quit:hover {
    background: var(--bad-soft);
    color: var(--bad);
  }
  .stopped {
    min-height: 100%;
    display: grid;
    place-items: center;
    padding: 24px;
    background: var(--bg);
  }
  .stopped-card {
    max-width: 440px;
    text-align: center;
    display: grid;
    gap: 8px;
    justify-items: center;
    padding: 32px 24px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  .stopped-card h1 {
    font-size: 20px;
    margin: 6px 0 0;
  }
  .stopped-card p {
    margin: 0;
  }
  .conn-l {
    line-height: 20px;
  }
  .conn-s {
    font-size: 12px;
    line-height: 16px;
    color: var(--muted);
  }
  .pip {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--idle);
    flex: none;
  }
  .conn.ok .pip {
    background: var(--ok-fill);
    box-shadow: 0 0 0 3px var(--ok-soft);
  }
  .conn.warn .pip {
    background: var(--warn-fill);
    box-shadow: 0 0 0 3px var(--warn-soft);
  }
  .conn.bad .pip {
    border-radius: 2px;
    transform: rotate(45deg);
    background: var(--bad-fill);
    box-shadow: 0 0 0 3px var(--bad-soft);
  }
  .main {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 56px;
    flex: none;
    padding: 0 24px;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  .where {
    display: flex;
    flex: 1;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }
  .where h1 {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .parent,
  .sep {
    flex: none;
    color: var(--muted);
    font-size: 16px;
  }
  .search {
    display: flex;
    flex: 0 1 320px;
    align-items: center;
    gap: 8px;
    height: 32px;
    min-width: 0;
    padding: 0 6px 0 11px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--muted);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: border-color var(--motion-mid) var(--ease-in-out);
  }
  .search:hover {
    border-color: var(--accent);
  }
  .ph {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .search kbd {
    flex: none;
  }
  .content {
    /* holds what is placed inside it (labels for screen readers, hidden radio buttons); without this they
       stretch the window, which then gets a scrollbar of its own next to this one */
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: auto;
    /* a bar that sticks to the bottom subtracts it (ServiceForm) */
    --page-pad-b: 40px;
    padding: 24px 24px var(--page-pad-b);
  }
  .content:focus {
    outline: none;
  }
  /* A low window: closer together, so that the menu needs no scrolling. */
  @media (max-height: 640px) {
    .nav {
      height: 32px;
    }
  }
  @media (max-width: 1000px) {
    .shell {
      --sidebar: 64px;
    }
    .nav span:not(.count),
    .brand .word,
    .conn > div {
      display: none;
    }
    nav {
      scrollbar-width: none;
    }
    .nav {
      justify-content: center;
      padding: 0;
    }
    /* The heading of a group becomes a line between the icons. */
    .group-t {
      height: 1px;
      margin: 0 8px 12px;
      padding: 0;
      overflow: hidden;
      background: var(--line);
      color: transparent;
      line-height: 1px;
    }
    .count {
      position: absolute;
      top: 2px;
      right: 2px;
      min-width: 16px;
      padding: 0 4px;
      font-size: 12px;
      line-height: 16px;
    }
    .foot {
      flex-direction: column;
      padding: 12px 0 0;
    }
    .conn {
      flex: none;
    }
    .brand {
      justify-content: center;
      padding: 4px 0;
    }
    .content {
      --page-pad-b: 32px;
      padding: 16px 16px var(--page-pad-b);
    }
    .top {
      padding: 0 16px;
    }
  }
  @media (max-width: 700px) {
    .parent,
    .sep {
      display: none;
    }
    .search {
      flex: none;
      justify-content: center;
      width: 32px;
      padding: 0;
    }
    .ph,
    .search kbd {
      display: none;
    }
  }
  @media (max-width: 560px) {
    .shell {
      --sidebar: 48px;
    }
    .side {
      padding: 16px 4px;
    }
    .content {
      --page-pad-b: 24px;
      padding: 12px 12px var(--page-pad-b);
    }
    .top {
      padding: 0 12px;
    }
  }
</style>
