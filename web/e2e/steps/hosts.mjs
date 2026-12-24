// e2e steps for hosts-file domains (0.0.7, stage 2), run by smoke.mjs against the mock (before the final checks).
//   export default async function steps(t)
// The mock plays Windows: turning it on "grants" access to the hosts file, the block follows the enabled sites that are
// not *.localhost, Undo takes the lines and the access back.
export default async function steps({ page, BASE, step, apiCall, assert }) {
  await step(
    "hosts: a .test site says it needs a hosts line; turning Domains on writes it, Undo takes it away",
    async () => {
      const site = await apiCall("POST", "/api/sites", {
        name: "Hosts shop",
        domain: "hosts-shop.test",
        type: "proxy",
        upstreamPort: 3000,
      });
      const local = await apiCall("POST", "/api/sites", {
        name: "Hosts local",
        domain: "hosts-local.localhost",
        type: "proxy",
        upstreamPort: 3001,
      });
      await page.goto(BASE + "/#/sites");
      const row = page.locator('tr[data-site="hosts-shop.test"]');
      await row.waitFor();
      await row.getByTestId("needs-hosts").waitFor();
      assert.equal(
        await page.locator('tr[data-site="hosts-local.localhost"]').getByTestId("needs-hosts").count(),
        0,
        ".localhost needs no line",
      );

      await page.getByTestId("address-button").click();
      await page.getByTestId("hosts-card").waitFor();
      await page.getByText("What does this change on my PC?").click();
      await page
        .getByTestId("hosts-explain")
        .getByText(/one\s+Windows prompt/i)
        .waitFor();
      await page.getByTestId("hosts-explain").getByText(/Undo/).waitFor();
      await page.getByTestId("hosts-on-btn").click();
      const on = page.getByTestId("hosts-on");
      await on.waitFor();
      await on.getByText("127.0.0.1 hosts-shop.test").waitFor();
      assert.equal(await on.getByText("hosts-local.localhost").count(), 0, "no line for a .localhost site");
      let st = await apiCall("GET", "/api/hosts");
      assert.deepEqual(st.entries, ["hosts-shop.test"]);
      assert.equal(st.enabled, true);
      assert.equal(st.writable, true);
      // saving settings (which sends hostsEnabled back) leaves it on
      const cur = await apiCall("GET", "/api/settings");
      assert.equal(cur.hostsEnabled, true);

      // the Sites page has no hint any more
      await page.getByRole("button", { name: "Cancel" }).click();
      await page.locator('tr[data-site="hosts-shop.test"]').waitFor();
      assert.equal(await page.getByTestId("needs-hosts").count(), 0);

      // a new .test site is added to the lines at once
      const api2 = await apiCall("POST", "/api/sites", {
        name: "Hosts api",
        domain: "api.hosts-shop.test",
        type: "proxy",
        upstreamPort: 3002,
      });
      st = await apiCall("GET", "/api/hosts");
      assert.deepEqual(st.wanted, ["api.hosts-shop.test", "hosts-shop.test"]);

      // Undo
      await page.getByTestId("address-button").click();
      await page.getByTestId("hosts-off").click();
      await page.getByTestId("hosts-on-btn").waitFor();
      await page.getByRole("button", { name: "Cancel" }).click();
      st = await apiCall("GET", "/api/hosts");
      assert.equal(st.enabled, false);
      assert.equal(st.writable, false, "the access is taken back");
      assert.deepEqual(st.entries, []);

      for (const s of [site, local, api2]) await apiCall("DELETE", `/api/sites/${s.id}`);
      await page.reload();
    },
  );
}
