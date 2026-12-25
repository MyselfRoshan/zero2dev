<script lang="ts">
  import { tick } from "svelte";
  import { fmtTime } from "../lib/format";
  import { toast, type LogEntry } from "../lib/store.svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    lines: LogEntry[];
    names?: Record<string, string>;
    onclear: () => void;
    emptyText?: string;
    height?: string;
  };
  let { lines, names, onclear, emptyText = "No output yet.", height = "100%" }: Props = $props();

  let filter = $state("");
  let errorsOnly = $state(false);
  // Long lines: wrapped, or one line each to scroll sideways. Remembered in this browser.
  const WRAP_KEY = "zero2dev.logs.wrap";
  const readWrap = () => {
    try {
      return localStorage.getItem(WRAP_KEY) !== "off";
    } catch {
      return true;
    }
  };
  let wrap = $state(readWrap());
  function toggleWrap() {
    wrap = !wrap;
    try {
      localStorage.setItem(WRAP_KEY, wrap ? "on" : "off");
    } catch {
      /* storage blocked: the choice lasts for this page */
    }
  }
  let paused = $state(false);
  let frozen = $state.raw<LogEntry[]>([]);
  let stick = $state(true);
  let box: HTMLDivElement;

  const source = $derived(paused ? frozen : lines);
  const find = $derived(filter.trim().toLowerCase());
  const errors = $derived(source.reduce((n, l) => n + (l.stream === "stderr" ? 1 : 0), 0));
  const shown = $derived(
    find || errorsOnly
      ? source.filter((l) => (!errorsOnly || l.stream === "stderr") && (!find || l.text.toLowerCase().includes(find)))
      : source,
  );
  /** A line cut where the filter matches, to mark it. */
  function parts(text: string): { text: string; hit: boolean }[] {
    const low = text.toLowerCase();
    const out: { text: string; hit: boolean }[] = [];
    let at = 0;
    for (let i = low.indexOf(find); i >= 0; i = low.indexOf(find, at)) {
      if (i > at) out.push({ text: text.slice(at, i), hit: false });
      out.push({ text: text.slice(i, i + find.length), hit: true });
      at = i + find.length;
    }
    if (at < text.length) out.push({ text: text.slice(at), hit: false });
    return out;
  }
  const hidden = $derived(paused ? Math.max(0, lines.length - frozen.length) : 0);
  // The names get one column as wide as the longest, so the output starts at the same place on every line.
  const nameWidth = $derived(Math.min(18, Math.max(6, ...Object.values(names ?? {}).map((n) => n.length))));

  function togglePause() {
    if (!paused) frozen = lines;
    paused = !paused;
    if (!paused) stick = true;
  }

  $effect(() => {
    void shown;
    if (stick) {
      tick().then(() => {
        if (box) box.scrollTop = box.scrollHeight;
      });
    }
  });

  function onscroll() {
    if (!box) return;
    stick = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
  }
  function jump() {
    if (!box) return;
    stick = true;
    box.scrollTop = box.scrollHeight;
  }
  function clear() {
    frozen = [];
    onclear();
  }
  async function copy() {
    const text = shown.map((l) => `${l.ts} ${l.stream} ${names?.[l.serviceId] ? names[l.serviceId] + " " : ""}${l.text}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast("success", `Copied ${shown.length} lines.`);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      toast(ok ? "success" : "error", ok ? `Copied ${shown.length} lines.` : "Could not copy. Select the text and copy it manually.");
    }
  }
</script>

<div class="viewer" style:height>
  <div class="bar">
    <label class="find">
      <Icon name="search" size={14} />
      <input type="search" placeholder="Filter lines" aria-label="Filter log lines" bind:value={filter} />
    </label>
    <button class="btn sm" class:on={errorsOnly} type="button" aria-pressed={errorsOnly} onclick={() => (errorsOnly = !errorsOnly)} disabled={!errors && !errorsOnly} title="Only what programs wrote to their error output" data-testid="log-errors"><Icon name="alert" size={14} /> Errors{errors ? ` ${errors}` : ""}</button>
    <span class="count mono">{shown.length}{find || errorsOnly ? ` / ${source.length}` : ""} lines</span>
    <span class="spacer"></span>
    <button class="btn sm ghost icon" class:on={wrap} type="button" aria-pressed={wrap} onclick={toggleWrap} aria-label="Wrap long lines" title="Wrap long lines"><Icon name="wrap" size={14} /></button>
    <button class="btn sm" aria-pressed={paused} onclick={togglePause}>
      <Icon name={paused ? "play" : "pause"} size={14} />{paused ? `Resume${hidden ? ` (${hidden} new)` : ""}` : "Pause"}
    </button>
    <button class="btn sm slim" onclick={copy} disabled={!shown.length} aria-label="Copy" title="Copy these lines"><Icon name="copy" size={14} /> <span>Copy</span></button>
    <button class="btn sm slim" onclick={clear} disabled={!lines.length && !frozen.length} aria-label="Clear" title="Empty this view. The saved log file keeps every line"><Icon name="broom" size={14} /> <span>Clear</span></button>
  </div>
  <div class="scroller">
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="lines mono" class:nowrap={!wrap} style:--names="{nameWidth}ch" bind:this={box} {onscroll} role="log" aria-label="Log output" tabindex="0">
      {#each shown as l (l.seq)}
        <div class="ln {l.stream}">
          <span class="ts">{fmtTime(l.ts)}</span>
          {#if names}<span class="svc">{names[l.serviceId] ?? l.serviceId}</span>{/if}
          <span class="tx">{#if find}{#each parts(l.text) as p, i (i)}{#if p.hit}<mark>{p.text}</mark>{:else}{p.text}{/if}{/each}{:else}{l.text}{/if}</span>
        </div>
      {:else}
        <div class="none">{find ? "No lines match the filter." : errorsOnly ? "No errors in these lines." : emptyText}</div>
      {/each}
    </div>
    {#if !stick}
      <button class="btn sm jump" onclick={jump}><Icon name="arrowDown" size={14} /> Jump to latest</button>
    {/if}
  </div>
</div>

<style>
  .viewer {
    container: viewer / inline-size;
    display: flex;
    flex-direction: column;
    min-height: 220px;
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    overflow: hidden;
    /* the dark is on the lines only, or it shows around the toolbar's rounded corners */
    background: var(--surface);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    background: var(--surface);
    border-bottom: 1px solid var(--line);
    flex-wrap: wrap;
  }
  .find {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 220px;
    padding-left: 8px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--muted);
  }
  .find input {
    border: 0;
    height: 28px;
    background: transparent;
    padding: 0 6px 0 0;
  }
  .find input:focus-visible {
    outline: none;
  }
  .find:focus-within {
    outline: 2px solid var(--accent);
  }
  .count {
    color: var(--muted);
    font-size: 12px;
  }
  .btn.on {
    border-color: var(--accent-border);
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .btn.ghost.on {
    border-color: transparent;
  }
  .scroller {
    position: relative;
    flex: 1;
    min-height: 0;
    background: var(--log-bg);
  }
  .lines {
    position: absolute;
    inset: 0;
    overflow: auto;
    padding: 8px 0;
    color: var(--log-text);
    font-size: 12px;
    line-height: 1.55;
  }
  .ln {
    display: flex;
    gap: 12px;
    padding: 0 14px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .ln:hover {
    background: rgb(255 255 255 / 0.04);
  }
  .nowrap .ln {
    width: max-content;
    min-width: 100%;
    white-space: pre;
  }
  /* The matched text on the always-dark log: the warning fill with dark ink reads in both themes. */
  mark {
    border-radius: 2px;
    background: var(--warn-fill);
    color: var(--log-bg);
  }
  .ts {
    flex: none;
    color: var(--log-dim);
  }
  .svc {
    flex: none;
    width: var(--names);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--log-sys);
  }
  .ln.stderr .tx {
    color: var(--log-err);
  }
  .ln.stderr {
    background: var(--log-err-bg);
    box-shadow: inset 2px 0 0 var(--log-err);
  }
  /* Output of a one-off task (npm install ...): a marker on the left sets it apart from the service's own lines. */
  .ln.task {
    box-shadow: inset 2px 0 0 var(--log-sys);
  }
  .ln.system .tx {
    color: var(--log-sys);
    font-style: italic;
  }
  .none {
    padding: 14px;
    color: var(--log-dim);
    font-family: var(--sans);
  }
  .jump {
    position: absolute;
    right: 18px;
    bottom: 14px;
    box-shadow: var(--shadow);
  }
  /* The toolbar stays on one line beside the details, and on two in a narrow window. */
  @container viewer (max-width: 680px) {
    .slim span {
      display: none;
    }
    .slim {
      width: 24px;
      padding: 0;
    }
  }
  @container viewer (max-width: 460px) {
    .ln {
      gap: 8px;
      padding: 0 10px;
    }
  }
</style>
