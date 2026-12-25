// e2e steps for sharing a site (0.0.7, stage 3), run by smoke.mjs against the mock (before the final checks).
//   export default async function steps(t)
// The mock plays the daemon and cloudflared: Share needs the cloudflared runtime and an enabled site, the tunnel starts
// without an address and gets one a moment later, and it ends on Stop or when the site goes off.
export default async function steps({ page, BASE, step, apiCall, assert, customService }) {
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
      await page.waitForFunction(
        async () =>
          (await (await fetch("/api/tunnels", { headers: { Authorization: "Bearer devtoken" } })).json()).length === 0,
      );
      const refused = await apiCall("POST", `/api/sites/${site.id}/share`, { hours: 4 });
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

  await step("share: the API refuses bad hours and a site that is not shared", async () => {
    const bad = await apiCall("POST", "/api/sites/nope/share", { hours: 99 });
    assert.ok(bad.error, "99 hours is refused");
    const gone = await apiCall("DELETE", "/api/sites/nope/share");
    assert.ok(gone.error, "nothing to stop");
  });
}
