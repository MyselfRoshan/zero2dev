<script lang="ts">
  // The Projects page (#/projects): groups of services and sites that start and stop together, each
  // with what is in it. #/projects?show={id} (from the search and the Services list) brings one into view.
  import { tick } from "svelte";
  import { api } from "../lib/api";
  import { groupServices } from "../lib/dashboard";
  import { deleteProjectMessage } from "../lib/projects";
  import { hashParam, navigate, router } from "../lib/router.svelte";
  import { app, attempt, lists, loadProjects } from "../lib/store.svelte";
  import type { Project } from "../lib/types";
  import ConfirmDialog from "../ui/ConfirmDialog.svelte";
  import ExportProjectDialog from "../ui/ExportProjectDialog.svelte";
  import Icon from "../ui/Icon.svelte";
  import PageHead from "../ui/PageHead.svelte";
  import ProjectPanel from "../ui/ProjectPanel.svelte";

  let deleting = $state<Project | null>(null);
  let deleteBusy = $state(false);
  let exporting = $state<Project | null>(null);
  const groups = $derived(groupServices(lists.projects, lists.services).projects);

  $effect(() => {
    void router.route; // again when the link changes while the page is open
    const id = hashParam("show");
    if (!id || !app.loaded.projects) return;
    void tick().then(() => {
      const title = document.getElementById(`prj-${id}`);
      title?.closest("article")?.scrollIntoView({ block: "start" });
      title?.focus({ preventScroll: true });
    });
  });

  async function confirmDelete() {
    if (!deleting) return;
    const p = deleting;
    deleteBusy = true;
    const ok = await attempt(async () => {
      await api.deleteProject(p.id);
      return true;
    }, `${p.name} deleted.`);
    deleteBusy = false;
    deleting = null;
    if (ok) await loadProjects();
  }
</script>

<PageHead sub="A project groups the services and sites of one piece of work, so you can start and stop them together.">
  <button class="btn" type="button" onclick={() => navigate("#/create")} data-tour="create-project" data-testid="projects-from-framework"><Icon name="rocket" /> New project from a framework</button>
  <button class="btn" type="button" onclick={() => navigate("#/projects/import")} data-tour="import-project" data-testid="projects-import" title="Set a project up from a zero2dev.json file, or from the folder of a cloned repository"><Icon name="download" /> Import project</button>
  <button class="btn" class:primary={lists.projects.length > 0} type="button" onclick={() => navigate("#/projects/new")} data-tour="new-project"><Icon name="plus" /> New project</button>
</PageHead>

{#if app.loaded.projects && lists.projects.length === 0}
  <div class="card empty" data-testid="projects-empty">
    <h2>No projects yet</h2>
    <p>Group the services and sites that belong together, such as an API, its database and its local address. One click then starts the whole set.</p>
    <div class="row wrap">
      <button class="btn primary" type="button" onclick={() => navigate("#/projects/new")}><Icon name="plus" /> Create your first project</button>
      <button class="btn" type="button" onclick={() => navigate("#/create")} data-testid="projects-empty-from-framework"><Icon name="rocket" /> Start from a framework</button>
      <button class="btn" type="button" onclick={() => navigate("#/projects/import")} data-testid="projects-empty-import"><Icon name="download" /> Import a project</button>
    </div>
  </div>
{:else}
  <div class="panels">
    {#each groups as g (g.project.id)}
      <ProjectPanel
        project={g.project}
        services={g.services}
        manage
        expanded={groups.length <= 4 || g.project.id === hashParam("show")}
        onexport={() => (exporting = g.project)}
        ondelete={() => (deleting = g.project)}
      />
    {/each}
  </div>
{/if}

{#if exporting}
  <ExportProjectDialog project={exporting} onclose={() => (exporting = null)} />
{/if}

{#if deleting}
  <ConfirmDialog title="Delete {deleting.name}?" message={deleteProjectMessage(deleting.name)} confirmLabel="Delete project" busy={deleteBusy} onconfirm={confirmDelete} oncancel={() => (deleting = null)} />
{/if}

<style>
  .panels {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
</style>
