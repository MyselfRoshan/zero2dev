// e2e steps for the Help page: what needs attention with its answer, the search, links to an answer and Back,
// the tutorials, and the details for a bug report. Run by smoke.mjs against the mock (before the final checks).
//   export default async function steps(t)
// t: { page, BASE, step, apiCall, shot, assert, customService, serviceRow, pickType }
// The mock (web/mock/server.mjs): a custom service whose command is "fail" crashes right after its start.
export default async function steps({ page, BASE, step, apiCall, shot, assert, customService }) {
  const find = page.getByTestId("help-find");
  const answer = (id) => page.locator(`details[data-topic="${id}"]`);
  const isOpen = (id) => answer(id).evaluate((d) => d.open);
  /** The ids of the answers on the page, in their order. */
  const ids = () => page.locator("details[data-topic]").evaluateAll((els) => els.map((e) => e.dataset.topic));
  const focused = () => page.evaluate(() => document.activeElement?.closest("details")?.dataset.topic);
  const at = async (hash) => {
    await page.goto(BASE + "/" + hash);
    await page.getByRole("heading", { level: 1, name: "Help" }).waitFor();
  };
  const allClosed = () => page.waitForFunction(() => !document.querySelector("details[data-topic][open]"));
  const inView = (id) =>
    page.waitForFunction((id) => {
      const top = document.getElementById(`help-${id}`)?.getBoundingClientRect().top ?? -1;
      return top >= 56 && top < innerHeight / 2;
    }, id);

  await page.setViewportSize({ width: 1280, height: 800 });

  await step("help: says what needs attention, with the answer to it", async () => {
    const bad = await apiCall("POST", "/api/services", customService("Help worker", { command: "fail" }));
    await at("#/help");
    await apiCall("POST", `/api/services/${bad.id}/start`);
    await page
      .getByTestId("attention")
      .getByText(/Help worker/)
      .waitFor({ timeout: 8000 });
    assert.equal(await page.getByTestId("help-fine").isVisible(), false, "all is not well now");
    await page.getByRole("link", { name: "A service does not start or stays failed" }).first().click();
    await page.waitForURL(/topic=failed/);
    await answer("failed").getByText("Look at the usual causes").waitFor();
    await inView("failed");
    await apiCall("DELETE", `/api/services/${bad.id}`);
    await page
      .getByTestId("attention")
      .getByText(/Help worker/)
      .waitFor({ state: "detached" });
    // one of the two is there, never both
    const trouble = await page.getByTestId("attention").count();
    assert.equal(await page.getByTestId("help-fine").isVisible(), trouble === 0);
  });

  await step("help: the search finds answers with the words people use, the best one open", async () => {
    await at("#/help");
    const all = await ids();
    assert.ok(all.length > 30, "every question is on the page");
    assert.ok(await find.evaluate((f) => f === document.activeElement), "ready to type");
    for (const [typed, id] of [
      ["port in use", "port"],
      ["certificate", "certificate"],
      ["php won't start", "php"],
      ["where are the logs", "where"],
      ["uninstall", "uninstall"],
    ]) {
      await find.fill(typed);
      await page.waitForFunction((id) => document.querySelector("details[data-topic]")?.dataset.topic === id, id);
      assert.ok(await isOpen(id), `${typed}: the best answer is open`);
      assert.ok((await ids()).length < 12, `${typed}: the rest is gone`);
    }
    await shot(page, "54-help-search");
    // Enter goes to the answer
    await page.keyboard.press("Enter");
    assert.equal(await focused(), "uninstall");
    // small words ask nothing yet, and an empty field has everything again
    await find.fill("how do I");
    assert.deepEqual(await ids(), all);
    await find.fill("");
    assert.deepEqual(await ids(), all);
  });

  await step("help: when nothing matches it says so, and offers words to try and the search", async () => {
    await at("#/help");
    await find.fill("kubernetes");
    const none = page.getByTestId("help-none");
    await none.getByRole("heading", { name: 'Nothing here matches "kubernetes"' }).waitFor();
    await none.getByRole("button", { name: "Search or run a command" }).click();
    await page.getByTestId("palette").waitFor();
    await page.keyboard.press("Escape");
    await page.getByTestId("palette").waitFor({ state: "detached" });
    await none.getByRole("button", { name: "certificate" }).click();
    assert.equal(await find.inputValue(), "certificate");
    assert.equal((await ids())[0], "certificate");
    // some of the words: the closest, and it says that they are only that
    await find.fill("snapshot of my kubernetes");
    await page.getByRole("heading", { name: "The closest answers" }).waitFor();
    assert.equal((await ids())[0], "undo");
  });

  await step("help: an answer leads to its place, and Back returns to it", async () => {
    await at("#/help");
    await find.fill("company network");
    await answer("proxy").getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("heading", { level: 1, name: "Settings" }).waitFor();
    await page.goBack();
    await page.getByRole("heading", { level: 1, name: "Help" }).waitFor();
    assert.equal(await find.inputValue(), "company network");
    assert.ok(await isOpen("proxy"));
    // opened by hand: the same without a search
    await find.fill("");
    await answer("undo").locator("summary").click();
    await page.waitForURL(/#\/help\?topic=undo$/);
    await answer("undo").getByRole("link", { name: "Projects", exact: true }).click();
    await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
    await page.goBack();
    await page.waitForURL(/#\/help\?topic=undo$/);
    await inView("undo");
    assert.ok(await isOpen("undo"));
    // Help in the menu starts over, at the top
    await page.locator('[data-tour="nav-help"]').click();
    await page.waitForURL(/#\/help$/);
    await allClosed();
    await page.waitForFunction(() => document.querySelector(".content").scrollTop === 0);
  });

  await step("help: a link opens an answer, scrolls to it and gives it the focus", async () => {
    await at("#/help?topic=share");
    await inView("share");
    assert.equal(await focused(), "share");
    await answer("share").getByText("Anyone who has the address can open the site").waitFor();
    // also when the page is open already
    await page.evaluate(() => (location.hash = "#/help?topic=https"));
    await inView("https");
    assert.equal(await focused(), "https");
    assert.equal(await isOpen("share"), false);
    await answer("https").getByRole("link", { name: "The browser warns about the certificate" }).click();
    await inView("certificate");
    // closing it takes it out of the address
    await answer("certificate").locator("summary").click();
    await page.waitForURL(/#\/help$/);
    // an answer that does not exist is just the page
    await at("#/help?topic=nonsense");
    await allClosed();
  });

  await step("help: tutorials start from an answer and from the list", async () => {
    const guide = page.getByTestId("tour-guide");
    await at("#/help?topic=address");
    await answer("address").getByRole("button", { name: "Show me: Give it an address like shop.localhost" }).click();
    await guide.getByText(/^Step 1 of \d+$/).waitFor();
    await page.getByText("A tutorial is running").waitFor();
    await page.getByRole("button", { name: "Restart: Give it a local domain" }).waitFor();
    await guide.getByRole("button", { name: "Exit the tutorial" }).click();
    await page.getByRole("button", { name: /: Install a runtime$/ }).click();
    await guide.getByText(/^Step 1 of \d+$/).waitFor();
    await guide.getByRole("button", { name: "Exit the tutorial" }).click();
    await page.getByText("A tutorial is running").waitFor({ state: "detached" });
  });

  await step("help: the details for a bug report say how it runs and nothing private", async () => {
    const svc = await apiCall(
      "POST",
      "/api/services",
      customService("Acme billing", {
        command: "fail",
        port: 3977,
        cwd: "C:\\work\\acme-billing",
        env: { API_KEY: "sk-live-0123456789" },
        args: ["--password", "hunter2"],
      }),
    );
    await apiCall("POST", `/api/services/${svc.id}/start`);
    await at("#/help");
    await page
      .getByTestId("attention")
      .getByText(/Acme billing/)
      .waitFor({ timeout: 8000 });
    await page.getByTestId("help-report").getByText("See what is copied").click();
    const shown = await page.getByTestId("help-details").textContent();
    await page.getByRole("button", { name: "Copy details for a bug report" }).click();
    await page.getByText("Details copied. Paste them into the report.").waitFor();
    const copied = (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n");
    assert.equal(copied, shown, "what is copied is what is shown");
    assert.match(copied, /^Zero2Dev \d+\.\d+\.\d+ on windows/);
    assert.match(copied, /Custom command, port 3977, failed/);
    for (const secret of ["Acme", "acme", "sk-live", "hunter2", "devtoken", ":\\"])
      assert.ok(!copied.includes(secret), `${secret} is not in it`);
    await apiCall("DELETE", `/api/services/${svc.id}`);
  });

  await step("help: with every answer open it fits narrow and wide windows", async () => {
    for (const width of [420, 700, 960, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await at("#/help");
      await page.evaluate(() => document.querySelectorAll("main details").forEach((d) => (d.open = true)));
      await page.waitForTimeout(200);
      const wide = await page.evaluate(() => {
        const main = document.querySelector("main");
        const d = document.documentElement;
        return [
          d.scrollWidth > innerWidth && "the window",
          d.scrollHeight > innerHeight && "the window, downwards",
          main.scrollWidth > main.clientWidth + 1 && "the page",
        ].filter(Boolean);
      });
      assert.deepEqual(wide, [], `at ${width} px: ${wide.join(", ")}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });
}
