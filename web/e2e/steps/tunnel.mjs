// e2e steps for sharing a site (0.0.7, stage 3), run by smoke.mjs against the mock (before the final checks).
//   export default async function steps(t)
// The mock plays the daemon and cloudflared: Share needs the cloudflared runtime and an enabled site, the tunnel starts
// without an address and gets one a moment later, and it ends on Stop or when the site goes off.
export default async function steps({ page, BASE, step, apiCall, assert, customService, shot }) {
  await step(
    "share: the dialog warns, needs cloudflared, then the site gets a public address and Stop ends it",
    async () => {
      const had = (await apiCall("GET", "/api/runtimes")).some((r) => r.kind === "cloudflared");
      // the site server has to run (the dialog and the daemon both check it)
      let caddy = (await apiCall("GET", "/api/services")).find((x) => x.kind === "caddy");
      if (!caddy) {
        await apiCall("POST", "/api/runtimes/register", {
          kind: "caddy",
          binary: "C:\\tools\\caddy\\caddy.exe",
          version: "2.10.0",
        });
        caddy = (await apiCall("GET", "/api/services")).find((x) => x.kind === "caddy");
      }
      assert.ok(caddy, "a Caddy service exists");
      const wasRunning = caddy.state === "running";
      if (!wasRunning) {
        await apiCall("POST", `/api/services/${caddy.id}/start`);
        await page.waitForFunction(
          async (sid) =>
            (await (await fetch("/api/services/" + sid, { headers: { Authorization: "Bearer devtoken" } })).json())
              .state === "running",
          caddy.id,
          { timeout: 8000 },
        );
      }
      const site = await apiCall("POST", "/api/sites", {
        name: "Share demo",
        domain: "share-demo.localhost",
        type: "proxy",
        upstreamPort: 3000,
      });
      await page.goto(BASE + "/#/sites");
      const row = page.locator('tr[data-site="share-demo.localhost"]');
      // a shared site has its panel in a row of its own under it
      const panel = page.locator('tr[data-share="share-demo.localhost"]');
      await row.waitFor();

      // without cloudflared the dialog says so and cannot start
      if (!had) {
        await row.getByTestId("share-site").click();
        const dlg = page.getByTestId("share-dialog");
        await dlg
          .getByTestId("share-warning")
          .getByText(/Anyone who has the address can open this site/)
          .waitFor();
        await dlg.getByTestId("share-need-cloudflared").waitFor();
        assert.equal(await page.getByTestId("share-go").isDisabled(), true, "Start sharing is off without cloudflared");
        await page.getByRole("button", { name: "Cancel" }).click();
      }
      const cf = had
        ? null
        : await apiCall("POST", "/api/runtimes/register", {
            kind: "cloudflared",
            binary: "C:\\tools\\cloudflared\\cloudflared.exe",
            version: "2026.12.0",
          });
      await page.reload();
      await row.waitFor();

      await row.getByTestId("share-site").click();
      const dlg = page.getByTestId("share-dialog");
      assert.equal(await dlg.getByRole("radio", { name: /4 hours/ }).isChecked(), true, "4 hours is the default");
      await dlg.getByRole("radio", { name: /1 hour/ }).check();
      await page.getByTestId("share-go").click();
      await dlg.waitFor({ state: "detached" });

      // the row shows progress, then the address and the time left
      const tun = panel.getByTestId("tunnel-row");
      await tun.waitFor();
      // the address is not offered (no link, no copy) until this PC can look it up
      await tun.getByTestId("tunnel-waiting").waitFor({ timeout: 8000 });
      assert.equal(await tun.getByTestId("tunnel-url").count(), 0, "no link while the address is not found yet");
      await tun.getByTestId("tunnel-url").waitFor({ timeout: 8000 });
      assert.match(
        await tun.getByTestId("tunnel-url").textContent(),
        /^https:\/\/share-demo-localhost-demo\.trycloudflare\.com$/,
      );
      await tun
        .getByTestId("tunnel-left")
        .getByText(/Shared for another (59 min|1 h)/)
        .waitFor();
      const list = await apiCall("GET", "/api/tunnels");
      assert.equal(list.length, 1);
      assert.equal(list[0].hours, 1);
      assert.equal(list[0].state, "running");
      assert.equal(list[0].ready, true);

      // Stop sharing
      await panel.getByTestId("stop-sharing").click();
      await tun.waitFor({ state: "detached" });
      assert.deepEqual(await apiCall("GET", "/api/tunnels"), []);

      // a site that is switched off is not shared any more
      await row.getByTestId("share-site").click();
      await page.getByTestId("share-go").click();
      await panel.getByTestId("tunnel-url").waitFor({ timeout: 8000 });
      await row.getByRole("button", { name: "Stop site Share demo" }).click();
      await row.getByRole("button", { name: "Stop site Share demo" }).click();
      await page.waitForFunction(
        async () =>
          (await (await fetch("/api/tunnels", { headers: { Authorization: "Bearer devtoken" } })).json()).length === 0,
      );
      const refused = await apiCall("POST", `/api/sites/${site.id}/share`, { hours: 4 });
      assert.match(refused.error?.message ?? "", /Start the site first/);
      assert.match(refused.error?.message ?? "", /Start the site first/);

      // a network that cannot find the address: the row says so (with the reason) and offers no link
      const slow = await apiCall("POST", "/api/sites", {
        name: "Slow DNS",
        domain: "slow-demo.localhost",
        type: "proxy",
        upstreamPort: 3001,
      });
      await page.reload();
      const slowRow = page.locator('tr[data-site="slow-demo.localhost"]');
      await slowRow.getByTestId("share-site").click();
      await page.getByTestId("share-go").click();
      const slowTun = page.locator('tr[data-share="slow-demo.localhost"]').getByTestId("tunnel-row");
      await slowTun.getByTestId("tunnel-slow").waitFor({ timeout: 8000 });
      await slowTun.getByText(/lookup: no such host/).waitFor();
      assert.equal(await slowTun.getByTestId("tunnel-url").count(), 0, "no link while the address cannot be found");
      await apiCall("DELETE", `/api/sites/${slow.id}`);

      await apiCall("DELETE", `/api/sites/${site.id}`);
      if (cf?.id) await apiCall("DELETE", `/api/runtimes/${cf.id}`);
      if (!wasRunning) {
        // the quit step expects Demo API to be the only service that runs
        await apiCall("POST", `/api/services/${caddy.id}/stop`);
        await page.waitForFunction(
          async (sid) =>
            (await (await fetch("/api/services/" + sid, { headers: { Authorization: "Bearer devtoken" } })).json())
              .state !== "running",
          caddy.id,
          { timeout: 8000 },
        );
      }
      await page.reload();
    },
  );

  await step("share: the dialog starts what the site is missing, one after the other", async () => {
    const cf = (await apiCall("GET", "/api/runtimes")).some((r) => r.kind === "cloudflared")
      ? null
      : await apiCall("POST", "/api/runtimes/register", {
          kind: "cloudflared",
          binary: "C:\\tools\\cloudflared\\cloudflared.exe",
          version: "2026.12.0",
        });
    const caddy = (await apiCall("GET", "/api/services")).find((x) => x.kind === "caddy");
    assert.notEqual(caddy.state, "running", "the step before stopped it");
    const app = await apiCall("POST", "/api/services", customService("Shared app", { port: 3777 }));
    const site = await apiCall("POST", "/api/sites", {
      name: "Shared app",
      domain: "shared-app.localhost",
      type: "proxy",
      serviceId: app.id,
    });
    await page.goto(BASE + "/#/dashboard");
    await page.reload();
    // the search leads to the dialog, it never makes a site public by itself
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Search or run a command" }).fill("share shared-app");
    await page.keyboard.press("Enter");
    const dlg = page.getByTestId("share-dialog");
    const go = page.getByTestId("share-go");
    await dlg
      .getByTestId("share-need-server")
      .getByRole("button", { name: `Start ${caddy.name}` })
      .click();
    // the site server runs now; the service behind the site does not, which only warns
    const need = dlg.getByTestId("share-need-service");
    await need.getByText(/Shared app is not running/).waitFor();
    assert.equal(await go.isEnabled(), true);
    await need.getByRole("button", { name: "Start Shared app" }).click();
    await need.waitFor({ state: "detached" });
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    assert.deepEqual(await apiCall("GET", "/api/tunnels"), []);
    for (const id of [app.id, caddy.id]) await apiCall("POST", `/api/services/${id}/stop`);
    await page.waitForFunction(
      async (sid) =>
        (await (await fetch("/api/services/" + sid, { headers: { Authorization: "Bearer devtoken" } })).json())
          .state === "stopped",
      caddy.id,
      { timeout: 8000 },
    );
    await apiCall("DELETE", `/api/sites/${site.id}`);
    await apiCall("DELETE", `/api/services/${app.id}`);
    if (cf?.id) await apiCall("DELETE", `/api/runtimes/${cf.id}`);
    await page.reload();
  });

  // The user's own domain: the mock takes any token that looks like one, and is connected after a moment.
  const TOKEN = "eyJhIjoiZGVtbyIsInQiOiJkZW1vIiwicyI6ImRlbW8ifQ==";
  const hasCloudflared = async () => (await apiCall("GET", "/api/runtimes")).find((r) => r.kind === "cloudflared");
  let added;

  await step("own domain: the token is pasted in Address settings, then the connection starts", async () => {
    added = (await hasCloudflared())
      ? null
      : await apiCall("POST", "/api/runtimes/register", {
          kind: "cloudflared",
          binary: "C:\\tools\\cloudflared\\cloudflared.exe",
          version: "2026.12.0",
        });
    await apiCall("POST", "/api/sites", {
      name: "Own domain",
      domain: "own-domain.localhost",
      type: "proxy",
      upstreamPort: 3000,
    });
    await page.goto(BASE + "/#/sites");
    await page.reload();
    const row = page.locator('tr[data-site="own-domain.localhost"]');

    // without a token, "My domain" leads to the place where it is pasted
    await row.getByTestId("share-site").click();
    const share = page.getByTestId("share-dialog");
    assert.equal(await share.getByRole("radio", { name: "Temporary address" }).isChecked(), true, "the default");
    await share.getByText("My domain", { exact: true }).click(); // a segmented control: the label is what is pressed
    await share.getByTestId("share-need-token").waitFor();
    await page.getByRole("button", { name: "Set up your domain" }).click();
    await share.waitFor({ state: "detached" });

    const card = page.getByTestId("domain-card");
    // the automatic way comes first and has the focus; a tunnel made by hand is the other one
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-testid") === "api-token");
    await card.getByTestId("setup-way").getByText("Tunnel token", { exact: true }).click();
    const input = card.getByTestId("tunnel-token");
    await input.waitFor();
    assert.equal(await input.getAttribute("type"), "password");
    // something else is refused, beside the field; Enter saves the token and not the form around it
    await input.fill("hello");
    await input.press("Enter");
    await card
      .getByTestId("token-error")
      .getByText(/That is not a tunnel token/)
      .waitFor();
    await input.fill("cloudflared.exe service install " + TOKEN);
    await shot(page, "26-own-domain-token");
    await card.getByRole("button", { name: "Save token" }).click();

    const state = card.getByTestId("connector-state");
    await state.getByText("Off", { exact: true }).waitFor();
    await card
      .getByTestId("connector-warnings")
      .getByText(/just for Zero2Dev/)
      .waitFor();
    await state.getByRole("button", { name: "Start the connection to your domain" }).click();
    await state.getByText("Connected", { exact: true }).waitFor();
    await card.getByRole("checkbox", { name: "Start with Zero2Dev" }).check();
    await page.waitForFunction(
      async () => (await (await fetch("/api/tunnel", { headers: { Authorization: "Bearer devtoken" } })).json()).keepOn,
    );
    const view = await apiCall("GET", "/api/tunnel");
    assert.equal(view.hasToken, true);
    assert.ok(!JSON.stringify(view).includes(TOKEN), "the token is never sent back");
    await shot(page, "27-own-domain-connected");
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
  });

  await step("own domain: a site gets its name, shows the values and the link, and the token is removed", async () => {
    const row = page.locator('tr[data-site="own-domain.localhost"]');
    await row.getByTestId("share-site").click();
    const share = page.getByTestId("share-dialog");
    await share.getByText("My domain", { exact: true }).click(); // a segmented control: the label is what is pressed
    const field = share.getByLabel("Address on your domain");
    const save = page.getByRole("button", { name: "Save", exact: true });
    assert.equal(await save.isDisabled(), true, "nothing to save yet");
    await field.fill("localhost");
    await field.press("Enter");
    await share.getByTestId("public-error").waitFor();
    // a name another site answers on is refused too, and the reason stands under the field
    const other = await apiCall("POST", "/api/sites", {
      name: "Taken",
      domain: "taken.example.com",
      type: "proxy",
      upstreamPort: 3001,
    });
    await field.fill("taken.example.com");
    await field.press("Enter");
    await share
      .getByTestId("public-error")
      .getByText(/already the domain of site "Taken"/)
      .waitFor();
    await apiCall("DELETE", `/api/sites/${other.id}`);
    await field.fill("https://Own.Example.com/");
    await save.click();
    const values = share.getByTestId("public-values");
    await values.getByText("own.example.com", { exact: true }).waitFor();
    await values.getByText("HTTP", { exact: true }).waitFor();
    const { service } = await apiCall("GET", "/api/tunnel");
    await values.getByText(service, { exact: true }).waitFor();
    await values.getByRole("button", { name: "Copy: Service URL" }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), service);
    assert.equal(await field.inputValue(), "own.example.com", "the field shows what was saved");
    const clash = await apiCall("POST", "/api/sites", {
      name: "Clash",
      domain: "own.example.com",
      type: "proxy",
      upstreamPort: 3001,
    });
    assert.match(clash.error?.message ?? "", /already the public address of site "Own domain"/);
    await share.getByTestId("public-connector").getByText("Connected", { exact: true }).waitFor();
    await shot(page, "28-own-domain-values");
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();

    const link = row.getByTestId("public-link");
    await link.waitFor();
    assert.equal(await link.getAttribute("href"), "https://own.example.com");
    await page.mouse.move(0, 0);
    await shot(page, "29-own-domain-row");
    await page.emulateMedia({ colorScheme: "dark" });
    await shot(page, "29b-own-domain-row-dark");
    await row.getByTestId("share-site").click();
    await share.getByTestId("public-values").waitFor(); // a site with a name opens at it
    await shot(page, "28b-own-domain-values-dark");

    // with the connection off the address is shown, but is not a link, and can be started from here
    await apiCall("POST", "/api/tunnel/stop");
    const conn = share.getByTestId("public-connector");
    await conn.getByText("Off", { exact: true }).waitFor();
    await row.getByTestId("public-address").waitFor();
    assert.equal(await link.count(), 0);
    await conn.getByRole("button", { name: "Start the connection to your domain" }).click();
    await conn.getByText("Connected", { exact: true }).waitFor();
    await link.waitFor();
    await page.emulateMedia({ colorScheme: "light" });
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();

    // a stopped site keeps its Share button: its name can still be removed, a temporary address is not offered
    const own = (await apiCall("GET", "/api/sites")).find((s) => s.domain === "own-domain.localhost");
    await apiCall("POST", `/api/sites/${own.id}/disable`);
    await row.getByTestId("public-address").waitFor();
    await row.getByTestId("share-site").click();
    await share.getByTestId("public-values").waitFor();
    assert.equal(await share.getByRole("radio", { name: "Temporary address" }).count(), 0);

    await share.getByRole("button", { name: "Remove this address" }).click();
    await values.waitFor({ state: "detached" });
    await row.getByTestId("public-link").waitFor({ state: "detached" });
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();

    await page.goto(BASE + "/#/sites?domain");
    const card = page.getByTestId("domain-card");
    await card.getByRole("button", { name: "Remove token" }).click();
    const sure = page.getByRole("dialog", { name: "Remove the tunnel token?" });
    await sure.getByRole("button", { name: "Remove token" }).click();
    await card.getByTestId("tunnel-token").waitFor();
    const after = await apiCall("GET", "/api/tunnel");
    assert.deepEqual([after.hasToken, after.keepOn, after.state], [false, false, "off"]);
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();

    const site = (await apiCall("GET", "/api/sites")).find((s) => s.domain === "own-domain.localhost");
    assert.ok(!("publicHostname" in site));
    await apiCall("DELETE", `/api/sites/${site.id}`);
    if (added?.id) await apiCall("DELETE", `/api/runtimes/${added.id}`);
    await page.reload();
  });

  // The automatic way: the mock's Cloudflare account has example.com and example.org. A token that starts with "stuck"
  // is saved, and fails when it is removed.
  const STUCK = "stuck_0123456789abcdefghijklmnopqrstuv";
  const GOOD = "good_0123456789abcdefghijklmnopqrstuvw";
  const narrow = async (name, part) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await part?.scrollIntoViewIfNeeded(); // the part to look at, further down on a narrow window
    await shot(page, name);
    await page.setViewportSize({ width: 1280, height: 800 });
  };
  const close = () => page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
  const autoSite = async () => (await apiCall("GET", "/api/sites")).find((s) => s.domain === "auto-shop.localhost");
  let autoRuntime;

  await step(
    "own domain, automatic: the permissions are listed, a bad API token says why, a good one is saved",
    async () => {
      autoRuntime = (await hasCloudflared())
        ? null
        : await apiCall("POST", "/api/runtimes/register", {
            kind: "cloudflared",
            binary: "C:\\tools\\cloudflared\\cloudflared.exe",
            version: "2026.12.0",
          });
      await apiCall("POST", "/api/sites", {
        name: "Auto shop",
        domain: "auto-shop.localhost",
        type: "proxy",
        upstreamPort: 3000,
      });
      await page.goto(BASE + "/#/sites?domain");
      const card = page.getByTestId("domain-card");
      const input = card.getByTestId("api-token");
      await input.waitFor();
      assert.equal(await input.getAttribute("type"), "password");
      assert.deepEqual(await card.getByTestId("api-permissions").locator("li").allTextContents(), [
        "Account > Cloudflare Tunnel > Edit",
        "Zone > DNS > Edit",
        "Zone > Zone > Read",
      ]);
      assert.equal(
        await card.getByRole("link", { name: "Make an API token in Cloudflare" }).getAttribute("href"),
        "https://dash.cloudflare.com/profile/api-tokens",
      );
      // only the body scrolls: the title and the buttons stay
      assert.equal(await page.getByRole("dialog").evaluate((d) => d.scrollHeight <= d.clientHeight), true);
      await shot(page, "30-api-token");
      await narrow("30n-api-token", card.getByRole("button", { name: "Save API token" }));
      const error = card.getByTestId("api-token-error");
      for (const [token, why] of [
        ["refused_0123456789abcdefghijklmnopqrst", /Cloudflare refused this API token/],
        ["nozone_0123456789abcdefghijklmnopqrstu", /can see no domain/],
        ["notunnel_0123456789abcdefghijklmnopqrs", /may not manage tunnels/],
      ]) {
        await input.fill(token);
        await input.press("Enter");
        await error.getByText(why).waitFor();
      }
      await input.fill(STUCK);
      await card.getByRole("button", { name: "Save API token" }).click();
      await card.getByTestId("api-saved").waitFor();
      const state = card.getByTestId("connector-state");
      await state.getByText(/starts when you give the first site its name/).waitFor();
      assert.equal(await state.getByRole("button").count(), 0, "nothing to start before the first name");
      const view = await apiCall("GET", "/api/tunnel");
      assert.deepEqual([view.mode, view.hasApiToken, view.hasToken], ["api", true, false]);
      assert.ok(!JSON.stringify(view).includes(STUCK), "the token is never sent back");
      await close();
    },
  );

  await step("own domain, automatic: a subdomain and a domain are all it takes", async () => {
    const row = page.locator('tr[data-site="auto-shop.localhost"]');
    await row.getByTestId("share-site").click();
    const share = page.getByTestId("share-dialog");
    await share.getByText("My domain", { exact: true }).click();
    const sub = share.getByLabel("Subdomain");
    const domain = share.getByRole("combobox", { name: "Domain", exact: true });
    const save = page.getByRole("dialog").locator('button[type="submit"]');
    await share.getByRole("option", { name: "example.org" }).waitFor({ state: "attached" });
    assert.deepEqual(await domain.locator("option").allTextContents(), ["example.com", "example.org"]);
    assert.equal(await sub.inputValue(), "auto-shop", "the site's own name is suggested");
    await sub.fill("api.shop");
    await share
      .locator('[data-testid="depth-note"].deep')
      .getByText(/needs a paid certificate/)
      .waitFor();
    const error = share.getByTestId("public-error");
    await sub.fill("taken-record");
    await sub.press("Enter");
    await error.getByText(/already has a DNS record in Cloudflare/).waitFor();
    await sub.fill("cf-down");
    await save.click();
    await error.getByText("Cloudflare: internal server error").waitFor();
    assert.ok(!("publicHostname" in (await autoSite())), "a failure leaves the site as it was");

    await domain.selectOption("example.org");
    await sub.fill("shop");
    await save.click();
    await share.getByTestId("public-saving").getByText("Setting this up in Cloudflare...").waitFor();
    assert.equal(await save.isDisabled(), true, "not twice");
    await share.getByTestId("public-saved").getByRole("link", { name: "https://shop.example.org" }).waitFor();
    await share.getByTestId("public-connector").getByText("Connected", { exact: true }).waitFor();
    assert.equal(await share.getByTestId("public-values").count(), 0, "nothing to enter in Cloudflare");
    await shot(page, "31-api-share");
    await narrow("31n-api-share", share.getByRole("button", { name: "Remove this address" }));
    await close();
    assert.equal(await row.getByTestId("public-link").getAttribute("href"), "https://shop.example.org");

    // opened again, the name is in its two parts; without a subdomain it is the domain itself
    await row.getByTestId("share-site").click();
    await share.getByRole("option", { name: "example.org" }).waitFor({ state: "attached" });
    assert.deepEqual([await sub.inputValue(), await domain.inputValue()], ["shop", "example.org"]);
    assert.equal(await save.isDisabled(), false, "an unchanged name can be saved again, to make what is missing");
    await share.getByTestId("public-resave").waitFor();
    await sub.fill("");
    await save.click();
    await share.getByTestId("public-saved").getByRole("link", { name: "https://example.org" }).waitFor();
    assert.equal((await autoSite()).publicHostname, "example.org");
    await close();
  });

  await step("own domain, automatic: removing the API token deletes what was made, or can forget it", async () => {
    await page.goto(BASE + "/#/sites?domain");
    const card = page.getByTestId("domain-card");
    const remove = async () => {
      await card.getByRole("button", { name: "Remove API token" }).click();
      const sure = page.getByRole("dialog", { name: "Remove the API token?" });
      await sure.getByText(/deletes the DNS records and the tunnel it made in Cloudflare/).waitFor();
      await sure.getByRole("button", { name: "Remove API token" }).click();
    };
    await remove();
    const failed = card.getByTestId("api-remove-error");
    await failed.getByText("Cloudflare: Authentication error").waitFor();
    await failed.getByText(/DNS records Zero2Dev made and its tunnel/).waitFor();
    assert.equal((await apiCall("GET", "/api/tunnel")).hasApiToken, true, "nothing was forgotten");
    await failed.scrollIntoViewIfNeeded();
    await shot(page, "32-api-remove-failed");
    await narrow("32n-api-remove-failed", failed.getByRole("button", { name: "Forget it anyway" }));
    await failed.getByRole("button", { name: "Forget it anyway" }).click();
    await card.getByTestId("api-token").waitFor();
    assert.equal((await apiCall("GET", "/api/tunnel")).mode, "token");
    assert.equal((await autoSite()).publicHostname, "example.org", "forgetting leaves the site its name");

    // the name is older than the next token: saving it again, unchanged, makes it in Cloudflare
    await card.getByTestId("api-token").fill(GOOD);
    await card.getByRole("button", { name: "Save API token" }).click();
    await card.getByTestId("api-saved").waitFor();
    const early = await apiCall("POST", "/api/tunnel/start");
    assert.match(early.error?.message ?? "", /Give a site a public address first/);
    await close();
    const row = page.locator('tr[data-site="auto-shop.localhost"]');
    await row.getByTestId("share-site").click();
    const share = page.getByTestId("share-dialog");
    await share.getByTestId("public-resave").waitFor();
    const conn = share.getByTestId("public-connector");
    assert.equal(await conn.getByRole("button").count(), 0, "no Start that could only fail");
    const save = page.getByRole("dialog").locator('button[type="submit"]');
    await share.getByRole("option", { name: "example.org" }).waitFor({ state: "attached" });
    await save.click();
    await conn.getByText("Connected", { exact: true }).waitFor();
    const site = await autoSite();
    await close();

    // when Cloudflare can be asked, the site's name goes with the token
    await page.goto(BASE + "/#/sites?domain");
    await card.getByTestId("api-saved").waitFor();
    await remove();
    await card.getByTestId("api-token").waitFor();
    assert.ok(!("publicHostname" in (await autoSite())));
    const after = await apiCall("GET", "/api/tunnel");
    assert.deepEqual([after.hasApiToken, after.hasToken, after.state], [false, false, "off"]);
    await close();

    await apiCall("DELETE", `/api/sites/${site.id}`);
    if (autoRuntime?.id) await apiCall("DELETE", `/api/runtimes/${autoRuntime.id}`);
    await page.reload();
  });

  await step("share: the API refuses bad hours and a site that is not shared", async () => {
    const bad = await apiCall("POST", "/api/sites/nope/share", { hours: 99 });
    assert.ok(bad.error, "99 hours is refused");
    const gone = await apiCall("DELETE", "/api/sites/nope/share");
    assert.ok(gone.error, "nothing to stop");
  });
}
