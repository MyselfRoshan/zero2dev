<script lang="ts">
  // A quiet Copy icon beside a path or a command.
  import { toast } from "../lib/store.svelte";
  import Icon from "./Icon.svelte";

  let { text, what }: { text: string; what: string } = $props();
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast("success", `${what} copied.`);
    } catch {
      toast("error", "Could not copy to the clipboard in this browser context.");
    }
  }
</script>

<button class="btn sm ghost icon" type="button" onclick={copy} aria-label="Copy: {what}" title="Copy"><Icon name="copy" size={14} /></button>
