<script lang="ts">
  // Why an install did not work, under the runtime's row, with the two ways on: once more, or from a file.
  import { isAntivirusError, isNetworkError, splitJobError } from "../lib/installer";
  import type { CatalogEntry, Job } from "../lib/types";
  import Icon from "./Icon.svelte";
  import InstallerLog from "./InstallerLog.svelte";

  type Props = { entry: CatalogEntry; job: Job; onretry: () => void; onimport: () => void; ondismiss: () => void };
  let { entry, job, onretry, onimport, ondismiss }: Props = $props();
  const parts = $derived(splitJobError(job.error));
</script>

<div class="notice bad fail" role="alert" data-failed={entry.id}>
  <Icon name="alert" />
  <div class="stack-s">
    <div class="top">
      <b class="grow">{entry.name} could not be installed{parts.step ? ` (step: ${parts.step})` : ""}.</b>
      <button class="btn sm ghost icon" type="button" onclick={ondismiss} aria-label="Dismiss" title="Dismiss"><Icon name="x" size={14} /></button>
    </div>
    <div class="errtext mono" data-testid="job-error">{job.error || "No error text was reported."}</div>
    {#if isNetworkError(job.error)}
      <p>
        This looks like a network problem. In <a href="#/settings">Settings</a> set a download proxy, or download
        <code>{entry.fileName}</code> yourself{#if entry.homepage}{" "}from the <a href={entry.homepage} target="_blank" rel="noreferrer">download page</a>{/if} and import the file.
      </p>
    {:else if isAntivirusError(job.error)}
      <p>Antivirus software may be scanning the new files. Wait a moment, then try again.</p>
    {/if}
    <InstallerLog>
      <button class="btn sm" type="button" onclick={onretry} aria-label="Try again to install {entry.name}"><Icon name="restart" size={14} /> Try again</button>
      <button class="btn sm" type="button" onclick={onimport} aria-label="Import file for {entry.name}"><Icon name="folder" size={14} /> Import file</button>
    </InstallerLog>
  </div>
</div>

<style>
  .fail {
    align-items: flex-start;
  }
  .stack-s {
    display: grid;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }
  .top {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  .errtext {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    padding: 8px 12px;
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line-strong);
    font-size: 12px;
    user-select: all;
  }
</style>
