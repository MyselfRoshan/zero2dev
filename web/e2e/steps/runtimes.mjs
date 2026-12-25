// e2e steps for the rows of the Runtimes page: one press installs, updates or opens, and after an update the row
// says what is left to do. Run by smoke.mjs against the mock (before the final checks).
//   export default async function steps(t)
// t: { page, BASE, step, apiCall, shot, assert, customService, serviceRow, pickType }
// The mock installs side by side like the program: the first version of a kind is its default, nothing is switched
// or removed by itself. Go 1.23.3 has the update 1.23.4.
export default async function steps({ page, BASE, step, apiCall, shot, assert }) {
  const card = (kind) => page.locator(`article[data-kind="${kind}"]`);
  const toggle = (kind) => card(kind).locator("button.toggle");
  // through another page, so that the list is made anew
  const at = async (hash) => {
    await page.goto(BASE + "/#/logs");
    await page.getByRole("heading", { level: 1, name: "Logs" }).waitFor();
    await page.goto(BASE + "/" + hash);
    await page.getByText(/Version lists checked/).waitFor();
  };
  const runtimes = async (kind) => (await apiCall("GET", "/api/runtimes")).filter((r) => !kind || r.kind === kind);
  const drop = async (kind) => {
    for (const r of await runtimes(kind)) assert.equal(await apiCall("DELETE", `/api/runtimes/${r.id}`), null, r.name);
  };
  const waitInstalled = async (kind, version) => {
    for (let i = 0; i < 80; i++) {
      if ((await runtimes(kind)).some((r) => r.version === version)) return;
      await page.waitForTimeout(150);
    }
    assert.fail(`${kind} ${version} was not installed`);
  };
  const focused = (locator) => locator.evaluate((el) => el === document.activeElement);

  await page.setViewportSize({ width: 1280, height: 800 });

  await step(
    "runtimes: one press in a row installs the version it names, and Open is there when it is done",
    async () => {
      await drop("dbeaver");
      await at("#/runtimes");
      const row = card("dbeaver");
      assert.equal(
        await toggle("dbeaver").getAttribute("aria-expanded"),
        "false",
        "nothing has to be folded out first",
      );
      await row.getByRole("button", { name: /^Install DBeaver \d/ }).focus();
      await page.keyboard.press("Enter");
      await row.getByRole("progressbar").waitFor();
      // the button says so and keeps the focus; pressing it once more starts nothing
      const busy = row.getByRole("button", { name: /^Installing DBeaver \d/ });
      assert.equal(await busy.getAttribute("aria-disabled"), "true");
      assert.ok(await focused(busy), "the focus stays on the button");
      await page.keyboard.press("Enter");
      await shot(page, "54-runtime-installing");
      const open = row.getByRole("button", { name: /^Open DBeaver/ });
      await open.waitFor({ timeout: 15000 });
      assert.ok(await focused(toggle("dbeaver")), "Install is gone, the focus is still in the row");
      const sent = page.waitForRequest((r) => /\/api\/runtimes\/[^/]+\/launch$/.test(r.url()) && r.method() === "POST");
      await open.click();
      await sent;
      assert.equal((await runtimes("dbeaver")).length, 1);
      // the row did not move away; the next time it is among what is installed
      assert.equal(await page.locator('[data-group="dbtools"] article[data-kind="dbeaver"]').count(), 1);
      await at("#/runtimes");
      await page.locator('[data-group="installed"] article[data-kind="dbeaver"]').waitFor();
    },
  );

  await step("runtimes: after an update the row offers to use it, to restart, and to remove the old one", async () => {
    await drop("go");
    await apiCall("POST", "/api/runtimes/install", { catalogId: "go-1.23.3" });
    await waitInstalled("go", "1.23.3");
    const svc = await apiCall("POST", "/api/services", {
      name: "Go worker",
      kind: "go",
      command: "",
      args: [],
      cwd: "C:\\work\\go-worker",
      env: {},
      port: 3655,
      healthPath: "",
      runtimeId: "",
      autostart: false,
      settings: {},
    });
    await apiCall("POST", `/api/services/${svc.id}/start`);
    await at("#/runtimes");
    const row = card("go");
    await row.getByRole("button", { name: "Update Go to 1.23.4" }).click();
    const next = row.getByTestId("update-next");
    await next.getByText("Go worker still uses 1.23.3, the default.").waitFor({ timeout: 15000 });
    await shot(page, "55-runtime-updated");
    // switching asks first: a service follows the default
    await next.getByRole("button", { name: "Use Go 1.23.4 from now on" }).click();
    await page
      .getByTestId("make-default-dialog")
      .getByText(/now 1\.23\.3/)
      .waitFor();
    await page.getByTestId("make-default-confirm").click();
    // it runs the old version until it restarts: the old one is not offered for removal before that
    await next.getByText("Go worker runs 1.23.3 until it restarts.").waitFor();
    assert.equal(await next.getByRole("button", { name: /^Remove/ }).count(), 0);
    await next.getByRole("button", { name: "Restart Go worker" }).click();
    await next.getByText("Nothing uses it any more.").waitFor({ timeout: 10000 });
    await next.getByRole("button", { name: /^Remove Go 1\.23\.3/ }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByText("Its folder is deleted. You can install it again at any time.").waitFor();
    await dlg.getByRole("button", { name: "Remove runtime" }).click();
    await next.waitFor({ state: "detached" });
    assert.deepEqual(
      (await runtimes("go")).map((r) => [r.version, r.default]),
      [["1.23.4", true]],
    );
    assert.ok(await focused(toggle("go")), "the focus is still in the row");
    // the version in use says so, and removing it warns
    await toggle("go").click();
    await row.locator('li[data-version="1.23.4"]').getByText("Used by Go worker").waitFor();
    await row.getByRole("button", { name: "Remove Go 1.23.4" }).click();
    await dlg.getByText(/Go worker is running and may use it\. Stop it first\./).waitFor();
    await dlg.getByRole("button", { name: "Cancel" }).click();
    await apiCall("DELETE", `/api/services/${svc.id}`);
  });

  await step("runtimes: a service that is set to the old version is named, with the way to change it", async () => {
    await apiCall("POST", "/api/runtimes/install", { catalogId: "go-1.23.3" });
    await waitInstalled("go", "1.23.3");
    const old = (await runtimes("go")).find((r) => r.version === "1.23.3");
    const svc = await apiCall("POST", "/api/services", {
      name: "Go legacy",
      kind: "go",
      command: "",
      args: [],
      cwd: "C:\\work\\go-legacy",
      env: {},
      port: 3656,
      healthPath: "",
      runtimeId: old.id,
      autostart: false,
      settings: {},
    });
    await at("#/runtimes?find=Go");
    const next = card("go").getByTestId("update-next");
    await next.getByText("Go legacy is set to 1.23.3.").waitFor();
    await next.getByRole("link", { name: "Change Go legacy" }).click();
    await page.waitForURL((u) => u.hash.startsWith(`#/services/${svc.id}/edit`));
    await page.getByLabel("Name", { exact: true }).waitFor();
    await apiCall("DELETE", `/api/services/${svc.id}`);
    await apiCall("DELETE", `/api/runtimes/${old.id}`);
  });

  await step("runtimes: a link opens what is there, offers to install what is not, and the way back", async () => {
    await drop("vscodium");
    await at("#/runtimes?find=Go");
    await card("go").locator('button.toggle[aria-expanded="true"]').waitFor();
    await card("go").getByLabel("Install another version").waitFor();
    // the page is open already, and this one is not installed: its Install is in view, nothing folds out
    await page.goto(BASE + "/#/runtimes?find=VSCodium");
    await card("vscodium")
      .getByRole("button", { name: /^Install VSCodium \d/ })
      .waitFor();
    assert.equal(await toggle("vscodium").getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator("article[data-kind]").count(), 1);
    await page.getByRole("button", { name: "Show everything" }).click();
    assert.ok((await page.locator("article[data-kind]").count()) > 15);
    assert.equal(await page.getByTestId("rt-find").inputValue(), "");
  });

  await step("runtimes: an install that runs already is followed, not refused", async () => {
    await at("#/runtimes?find=VSCodium");
    const entry = (await apiCall("GET", "/api/catalog")).find((c) => c.kind === "vscodium" && c.supported);
    // as if it was asked for before a reload, or in another window
    await apiCall("POST", "/api/runtimes/install", { catalogId: entry.id });
    await card("vscodium")
      .getByRole("button", { name: /^Install VSCodium \d/ })
      .click();
    await card("vscodium").getByRole("progressbar").waitFor();
    await card("vscodium")
      .getByRole("button", { name: /^Open VSCodium/ })
      .waitFor({ timeout: 15000 });
    assert.equal(await page.getByText(/already being installed/).count(), 0);
    assert.equal((await runtimes("vscodium")).length, 1);
  });

  await step(
    "runtimes: what you have comes first, and a chosen group stays together, in narrow windows too",
    async () => {
      const groups = () => page.locator("section[data-group]").evaluateAll((els) => els.map((e) => e.dataset.group));
      const kinds = () => page.locator("article[data-kind]").evaluateAll((els) => els.map((e) => e.dataset.kind));
      await at("#/runtimes");
      assert.equal((await groups())[0], "installed");
      const have = new Set((await runtimes()).map((r) => r.kind));
      const top = await page
        .locator('[data-group="installed"] article')
        .evaluateAll((els) => els.map((e) => e.dataset.kind));
      assert.deepEqual(new Set(top), have, "everything that is installed");
      assert.equal(new Set(await kinds()).size, (await kinds()).length, "and each runtime once");
      await page.getByRole("button", { name: "Languages", exact: true }).click();
      assert.deepEqual(await groups(), ["languages"]);
      assert.deepEqual(await kinds(), ["node", "php", "go", "java", "python", "rust"]);
      // narrow: the same choice as a list
      await page.setViewportSize({ width: 420, height: 800 });
      const show = page.getByRole("combobox", { name: "Show", exact: true });
      assert.equal(await show.inputValue(), "languages");
      await show.selectOption("databases");
      assert.deepEqual(await kinds(), ["mariadb", "mysql", "postgres", "redis"]);
      await shot(page, "56-runtimes-420");
      await page.setViewportSize({ width: 1280, height: 800 });
    },
  );

  await step("runtimes: a runtime in use names the program and stops it only when asked", async () => {
    const installed = async () => (await runtimes("cloudflared")).filter((r) => r.source === "installed");
    if (!(await installed()).length) {
      const entry = (await apiCall("GET", "/api/catalog")).find((e) => e.kind === "cloudflared" && e.os === "windows");
      await apiCall("POST", "/api/runtimes/install", { catalogId: entry.id });
      await waitInstalled("cloudflared", entry.version);
    }
    const [rt] = await installed();
    await at("#/runtimes");
    await toggle("cloudflared").click();
    const remove = card("cloudflared").getByRole("button", { name: `Remove cloudflared ${rt.version}`, exact: true });
    const dlg = page.getByRole("dialog");
    await remove.click();
    await dlg.getByRole("button", { name: "Remove runtime" }).click();
    await dlg.getByText(/cloudflared\.exe \(process 14712\) is running/).waitFor();
    await shot(page, "57-runtime-in-use");
    // Cancel leaves it where it is
    await dlg.getByRole("button", { name: "Cancel" }).click();
    assert.equal((await installed()).length, 1);
    await remove.click();
    await dlg.getByRole("button", { name: "Remove runtime" }).click();
    await dlg.getByRole("button", { name: "Stop it and remove" }).click();
    await dlg.waitFor({ state: "detached" });
    assert.equal((await runtimes("cloudflared")).filter((r) => r.id === rt.id).length, 0);
  });

  await step("runtimes: Update all installs every update beside what is there, and switches nothing", async () => {
    await at("#/runtimes");
    const before = await runtimes();
    const all = page.getByTestId("update-all");
    const n = Number((await all.textContent()).match(/\d+/)[0]);
    assert.ok(n > 1, `${n} updates`);
    await all.click();
    await all.waitFor({ state: "detached", timeout: 30000 });
    for (let i = 0; i < 100 && (await runtimes()).length < before.length + n; i++) await page.waitForTimeout(150);
    const after = await runtimes();
    assert.equal(after.length, before.length + n);
    for (const r of before)
      assert.equal(after.find((x) => x.id === r.id)?.default, r.default, `${r.name} is as it was`);
    await page.getByTestId("update-next").first().waitFor();
  });
}
