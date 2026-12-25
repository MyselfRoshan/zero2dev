// e2e steps for finding your way (0.0.6): the search (Ctrl+K), the New menu, Needs attention, the project
// rail, and narrow windows. Run by smoke.mjs against the mock (before the final checks).
//   export default async function steps(t)
// t: { page, BASE, step, apiCall, shot, assert, customService, serviceRow, pickType }
// The mock (web/mock/server.mjs): a custom service whose command is "fail" crashes right after its start.
export default async function steps({ page, BASE, step, apiCall, shot, assert }) {
  const palette = page.getByTestId("palette");
  const box = palette.getByRole("combobox", { name: "Search or run a command" });
  const on = palette.locator('[role="option"][aria-selected="true"]');
  const at = async (hash) => {
    await page.goto(BASE + "/" + hash);
    await page.getByRole("heading", { level: 1 }).first().waitFor();
  };
  const search = async (text) => {
    await page.keyboard.press("Control+k");
    await box.waitFor();
    await box.fill(text);
  };
  const service = (name, extra = {}) => ({
    name,
    kind: "node",
    command: "",
    args: ["server.js"],
    cwd: "C:\\work\\" + name.toLowerCase().replaceAll(" ", "-"),
    env: {},
    port: 0,
    healthPath: "",
    runtimeId: "",
    autostart: false,
    ...extra,
  });
  const waitState = (id, state) =>
    page.waitForFunction(
      async ([id, state]) => {
        const r = await fetch("/api/services/" + id, { headers: { Authorization: "Bearer devtoken" } });
        return (await r.json()).state === state;
      },
      [id, state],
      { polling: 100, timeout: 8000 },
    );

  await page.setViewportSize({ width: 1280, height: 800 });
  await at("#/dashboard");
  const db = await apiCall("POST", "/api/services", service("Rail store", { port: 3611 }));
  const api = await apiCall("POST", "/api/services", service("Rail API", { port: 3612, dependsOn: [db.id] }));
  const site = await apiCall("POST", "/api/sites", {
    name: "Rail site",
    domain: "rail.localhost",
    type: "proxy",
    root: "",
    serviceId: api.id,
    upstreamPort: 0,
    https: false,
    enabled: true,
  });
  // the app first, on purpose: Start still brings the store up before it
  const project = await apiCall("POST", "/api/projects", {
    name: "Rail",
    serviceIds: [api.id, db.id],
    siteIds: [site.id],
  });
  // a second one: a single project is shown open
  const other = await apiCall("POST", "/api/projects", { name: "Rail rest", serviceIds: [db.id], siteIds: [] });

  await step("search: Ctrl+K on any page opens a service, a page and a runtime", async () => {
    await at("#/settings");
    await search("rail api");
    // the thing itself comes before what can be done with it
    await on.locator('[class~="lb"]').getByText("Rail API", { exact: true }).waitFor();
    await shot(page, "50-search");
    await page.keyboard.press("Enter");
    await page.waitForURL((u) => u.hash === `#/services/${api.id}`);
    assert.equal(await palette.count(), 0, "running a command closes the search");
    // a page by what it is about
    await search("download proxy");
    await page.keyboard.press("Enter");
    await page.waitForURL(/#\/settings/);
    // a dialog of a page, by a word in it
    await search("certificate");
    await page.keyboard.press("Enter");
    await page.waitForURL((u) => u.hash === "#/sites");
    await page.getByTestId("address-settings").waitFor();
    // a dialog of choices starts on the one that is chosen
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "port-style");
    await page.keyboard.press("Escape");
    await page.getByTestId("address-settings").waitFor({ state: "detached" });
    // a runtime opens its row, installed or not
    await search("install go");
    assert.equal(await on.getAttribute("data-command"), "rt:go");
    await page.keyboard.press("Enter");
    await page.waitForURL(/#\/runtimes\?find=/);
    await page.locator('[data-tour="nav-runtimes"][aria-current="page"]').waitFor();
    assert.equal(await page.locator('.nav[aria-current="page"]').count(), 1, "one page is the current one");
    await page.locator('article[data-kind="go"] [data-tour="rt-install"]').waitFor();
  });

  await step("search: starts and stops things, and offers only what can be done now", async () => {
    await at("#/logs");
    await search("rail store");
    await palette.locator(`[data-command="svc:${db.id}:start"]`).waitFor();
    assert.equal(await palette.locator(`[data-command="svc:${db.id}:stop"]`).count(), 0);
    await box.fill("start rail store");
    await page.keyboard.press("Enter");
    await waitState(db.id, "running");
    await search("stop rail store");
    await on.getByText("Stop Rail store").waitFor();
    assert.equal(await palette.locator(`[data-command="svc:${db.id}:start"]`).count(), 0);
    await page.keyboard.press("Enter");
    await waitState(db.id, "stopped");
    // nothing found says so
    await search("zzzz");
    await palette.getByText(/Nothing matches "zzzz"/).waitFor();
    await page.keyboard.press("Escape");
    await palette.waitFor({ state: "detached" });
  });

  await step("search: arrow keys move, Escape gives the focus back", async () => {
    await at("#/services");
    const button = page.getByTestId("palette-button");
    await button.click();
    await box.waitFor();
    const first = await on.getAttribute("data-command");
    await page.keyboard.press("ArrowDown");
    const second = await on.getAttribute("data-command");
    assert.notEqual(second, first);
    await page.keyboard.press("ArrowUp");
    assert.equal(await on.getAttribute("data-command"), first);
    // up from the first goes to the last
    await page.keyboard.press("ArrowUp");
    const last = await palette.locator('[role="option"]').last().getAttribute("data-command");
    assert.equal(await on.getAttribute("data-command"), last);
    // the field keeps the focus and names the line a screen reader should read
    assert.equal(await box.getAttribute("aria-activedescendant"), await on.getAttribute("id"));
    await page.keyboard.press("Escape");
    await palette.waitFor({ state: "detached" });
    assert.ok(await button.evaluate((b) => b === document.activeElement), "focus is back on the search button");
  });

  await step("dialogs: a question starts on Cancel and gives the focus back", async () => {
    await at("#/services");
    const del = page.getByRole("button", { name: "Delete Rail API" });
    await del.focus();
    await page.keyboard.press("Enter");
    const dlg = page.getByRole("dialog");
    await dlg.waitFor();
    // Enter pressed twice must not delete
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Cancel");
    await page.keyboard.press("Escape");
    await dlg.waitFor({ state: "detached" });
    assert.ok(await del.evaluate((b) => b === document.activeElement), "focus is back on the button");
  });

  await step("service page: deleting it says so once, without an error about the missing service", async () => {
    const gone = await apiCall("POST", "/api/services", service("Short lived"));
    await at(`#/services/${gone.id}`);
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete service" }).click();
    await page.waitForURL((u) => u.hash === "#/services");
    await page.getByText("Short lived deleted.").waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.getByText(/not found/).count(), 0);
  });

  await step("New menu: creates from any page, with the keyboard", async () => {
    await at("#/logs");
    const button = page.getByTestId("new-menu-button");
    await button.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByTestId("new-menu");
    await menu.waitFor();
    const first = menu.getByRole("menuitem").first();
    const focused = await first.evaluate(
      (m) => new Promise((done) => requestAnimationFrame(() => done(m === document.activeElement))),
    );
    assert.ok(focused, "the first choice has the focus");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    assert.ok(await button.evaluate((b) => b === document.activeElement), "focus is back on New");
    await button.click();
    await menu.getByRole("menuitem", { name: /^Site/ }).click();
    await page.waitForURL(/#\/sites/);
    await page.locator("#site-form").waitFor();
    // and once more while the page is open
    const field = await page.evaluate(() => document.activeElement?.closest("label")?.textContent?.trim());
    assert.equal(field, "Name", "the form opens with the focus in its first field");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await page.locator("#site-form").waitFor({ state: "detached" });
    await button.click();
    await menu.getByRole("menuitem", { name: /^Site/ }).click();
    await page.locator("#site-form").waitFor();
    // the service it points to fills in the empty name and domain
    await page
      .locator("#site-form")
      .getByRole("combobox", { name: /^Service/ })
      .selectOption(api.id);
    assert.equal(await page.getByLabel("Name", { exact: true }).inputValue(), "Rail API");
    assert.equal(await page.getByLabel("Address", { exact: true }).inputValue(), "rail-api");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  });

  await step("dashboard: a project comes up along its rail, in start order", async () => {
    await at("#/dashboard");
    const card = page.locator('article[data-project="Rail"]');
    await card.scrollIntoViewIfNeeded();
    // at rest it is one line
    assert.equal(await card.locator("ol").count(), 0);
    await card.getByRole("button", { name: "Start Rail" }).click();
    await card.locator('[data-testid="project-state"][data-state="running"]').waitFor({ timeout: 10000 });
    const rows = await card.locator("ol article.svc").evaluateAll((els) => els.map((e) => e.dataset.service));
    assert.deepEqual(rows, ["Rail store", "Rail API"], "the store first, as Start brings them up");
    await shot(page, "51-project-rail");
    await card.getByRole("button", { name: "Stop Rail", exact: true }).click();
    await card.locator('[data-testid="project-state"][data-state="stopped"]').waitFor({ timeout: 10000 });
    // the rows stay: nothing disappears under the pointer
    assert.equal(await card.locator("ol article.svc").count(), 2);
    // Stop stops the project's sites too, as Start started them
    await page.getByRole("button", { name: "Start site Rail site" }).waitFor();
    // the sites go off after the last service is down
    let on = true;
    for (let i = 0; i < 100 && on; i++) {
      on = (await apiCall("GET", "/api/sites")).find((s) => s.id === site.id).enabled;
      if (on) await page.waitForTimeout(50);
    }
    assert.equal(on, false);
  });

  await step("a page that opens while services come up shows where they ended up", async () => {
    // Zero2Dev opens the dashboard when it starts, together with the services: hold the page's ear shut until
    // the service is up, so that nothing tells it
    const ticket = /\/api\/events\/ticket$/;
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(ticket, async (route) => {
      await held;
      await route.continue();
    });
    await at("#/services");
    await page.reload();
    const row = page.locator('tr[data-service="Rail store"]');
    await row.locator('[data-state="stopped"]').first().waitFor();
    await apiCall("POST", `/api/services/${db.id}/start`);
    await waitState(db.id, "running");
    await page.waitForTimeout(2000); // until everything about it has been said, and not heard
    assert.equal(await row.locator('[data-state="running"]').count(), 0, "the page has not heard of it");
    release();
    await row.locator('[data-state="running"]').first().waitFor({ timeout: 4000 });
    await page.unrouteAll({ behavior: "wait" });
    await apiCall("POST", `/api/services/${db.id}/stop`);
    await waitState(db.id, "stopped");
  });

  await step("a list that arrives late does not undo what the page has heard since", async () => {
    await apiCall("POST", `/api/services/${db.id}/start`);
    await waitState(db.id, "running");
    await at("#/services");
    const row = page.locator('tr[data-service="Rail store"]');
    await row.locator('[data-state="running"]').first().waitFor();
    // the list is read while the service stops, and is on its way until it has stopped
    let late = 0;
    await page.route(/\/api\/services$/, async (route) => {
      if (route.request().method() !== "GET" || late++) return route.continue();
      const old = await route.fetch();
      assert.equal((await old.json()).find((s) => s.id === db.id).state, "stopping");
      await row.locator('[data-state="stopped"]').first().waitFor();
      await route.fulfill({ response: old });
    });
    await apiCall("POST", `/api/services/${db.id}/stop`);
    const made = await apiCall("POST", "/api/services", service("Rail extra")); // makes the page read its list
    await page.locator('tr[data-service="Rail extra"]').waitFor();
    await page.waitForTimeout(500);
    assert.ok(late > 0, "the list was held back");
    assert.equal(await row.locator("[data-state]").first().getAttribute("data-state"), "stopped");
    await page.unrouteAll({ behavior: "wait" });
    await apiCall("DELETE", `/api/services/${made.id}`);
  });

  await step("needs attention: a crash, then the failed service, with its button and Dismiss", async () => {
    const bad = await apiCall("POST", "/api/services", service("Attention job", { kind: "custom", command: "fail" }));
    await at("#/dashboard");
    const card = page.getByTestId("attention");
    await apiCall("POST", `/api/services/${bad.id}/start`);
    const crash = card.locator(`[data-attention="crash:${bad.id}"]`);
    await crash.getByText(/Attention job/).waitFor({ timeout: 8000 });
    await shot(page, "52-needs-attention");
    // the menu says so on every page
    await page.getByTestId("crash-count").waitFor();
    // after a reload the crash itself is forgotten, the failed service is not
    await page.reload();
    const failed = card.locator(`[data-attention="failed:${bad.id}"]`);
    await failed.getByText("Attention job failed").waitFor();
    await failed.getByRole("button", { name: "Start again" }).click();
    await crash.waitFor({ timeout: 8000 });
    await crash.getByRole("button", { name: "Dismiss" }).click();
    await crash.waitFor({ state: "detached" });
    assert.equal(await failed.count(), 0, "dismissed means gone, not shown as failed instead");
    await apiCall("DELETE", `/api/services/${bad.id}`);
  });

  await step("service page: the live output is in view without scrolling", async () => {
    await at(`#/services/${api.id}`);
    const log = page.getByRole("log", { name: "Log output" });
    await log.waitFor();
    const { y } = await log.boundingBox();
    assert.ok(y < 400, `the output starts at ${Math.round(y)} px`);
    // what it belongs with is linked
    await page.getByRole("link", { name: "Rail store" }).waitFor();
    await page.getByRole("main").getByRole("link", { name: "Rail", exact: true }).waitFor();
  });

  await step("narrow windows: no page scrolls sideways, none twice, and every button stays in reach", async () => {
    const pages = [
      "#/dashboard",
      "#/projects",
      "#/services",
      "#/sites",
      "#/logs",
      "#/runtimes",
      "#/environment",
      "#/migrate",
      "#/settings",
      "#/help",
      "#/services/new",
      "#/create",
      "#/projects/new",
      "#/projects/import",
      `#/services/${api.id}`,
      `#/projects/${project.id}/snapshots`,
    ];
    for (const width of [420, 700, 960]) {
      await page.setViewportSize({ width, height: 800 });
      for (const hash of pages) {
        await at(hash);
        await page.waitForTimeout(150);
        const wide = await page.evaluate(() => {
          const main = document.querySelector("main");
          const out = [];
          if (document.documentElement.scrollWidth > innerWidth) out.push("the window");
          // only the content scrolls: a window that scrolls too shows two scrollbars side by side
          if (document.documentElement.scrollHeight > innerHeight) out.push("the window, downwards");
          if (main && main.scrollWidth > main.clientWidth + 1) out.push("the page");
          // a list that scrolls its own rows sideways hides their buttons just the same
          for (const el of document.querySelectorAll(".t-wrap"))
            if (el.scrollWidth > el.clientWidth + 1) out.push("a table");
          return out;
        });
        assert.deepEqual(wide, [], `${hash} at ${width} px scrolls where it should not: ${wide.join(", ")}`);
      }
    }
    await page.setViewportSize({ width: 420, height: 800 });
    await at("#/services");
    const start = page.locator('tr[data-service="Rail API"]').getByRole("button", { name: "Start Rail API" });
    await start.scrollIntoViewIfNeeded();
    const b = await start.boundingBox();
    assert.ok(b.x >= 0 && b.x + b.width <= 420, "Start is inside the window");
    await shot(page, "53-services-420");
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await apiCall("DELETE", `/api/projects/${project.id}`);
  await apiCall("DELETE", `/api/projects/${other.id}`);
  await apiCall("DELETE", `/api/sites/${site.id}`);
  await apiCall("DELETE", `/api/services/${api.id}`);
  await apiCall("DELETE", `/api/services/${db.id}`);
}
