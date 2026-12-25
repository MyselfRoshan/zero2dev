<script lang="ts">
  // "New" in the top bar: everything that can be created, from any page.
  import Icon from "./Icon.svelte";

  const ITEMS = [
    { href: "#/create", icon: "rocket", label: "Project from a framework", text: "Laravel, Next.js, Django and more" },
    { href: "#/services/new", icon: "services", label: "Service", text: "An app or a database that Zero2Dev runs" },
    { href: "#/sites?new", icon: "sites", label: "Site", text: "A local address like shop.localhost" },
    { href: "#/projects/new", icon: "projects", label: "Project", text: "Services and sites that start together" },
    { href: "#/projects/import", icon: "download", label: "Import a project", text: "From a zero2dev.json or a cloned repository" },
  ];

  let open = $state(false);
  let root = $state<HTMLElement | null>(null);
  let trigger = $state<HTMLButtonElement | null>(null);
  let list = $state<HTMLElement | null>(null);
  const items = () => [...(list?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

  function close(refocus: boolean) {
    open = false;
    if (refocus) trigger?.focus();
  }
  $effect(() => {
    if (!open) return;
    queueMicrotask(() => items()[0]?.focus());
    const onDown = (e: PointerEvent) => {
      if (root && !root.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  });

  function onKey(e: KeyboardEvent) {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 };
    if (e.key in to) {
      e.preventDefault();
      all[(to[e.key] + all.length) % all.length]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") close(false);
  }
</script>

<div class="new" bind:this={root}>
  <button
    type="button"
    class="btn"
    class:on={open}
    bind:this={trigger}
    onclick={() => (open = !open)}
    onkeydown={(e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        open = true;
      }
    }}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls="new-menu"
    aria-label="New"
    data-testid="new-menu-button"
  >
    <Icon name="plus" /><span class="t">New</span><span class="t chev"><Icon name="chevronDown" size={14} /></span>
  </button>
  {#if open}
    <div class="menu" id="new-menu" role="menu" aria-label="New" tabindex="-1" bind:this={list} onkeydown={onKey} data-testid="new-menu">
      {#each ITEMS as i (i.href)}
        <a role="menuitem" tabindex="-1" href={i.href} onclick={() => close(false)}>
          <Icon name={i.icon} />
          <span class="tx"><span>{i.label}</span><span class="small muted">{i.text}</span></span>
        </a>
      {/each}
    </div>
  {/if}
</div>

<style>
  .new {
    position: relative;
  }
  .chev {
    display: inline-flex;
    margin-right: -4px;
    color: var(--muted);
  }
  .btn.on {
    border-color: var(--accent);
    color: var(--accent-text);
  }
  .menu {
    top: calc(100% + 8px);
    right: 0;
    width: 320px;
    max-width: calc(100vw - 24px);
  }
  .menu a {
    align-items: flex-start;
    gap: 12px;
    padding: 8px 12px;
    white-space: normal;
  }
  .menu a > :global(svg) {
    flex: none;
    margin-top: 3px;
    color: var(--accent-text);
  }
  .tx {
    display: grid;
  }
  @media (max-width: 700px) {
    .btn {
      width: 32px;
      padding: 0;
    }
    .t {
      display: none;
    }
  }
</style>
