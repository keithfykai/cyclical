import test from "node:test";
import assert from "node:assert/strict";
import { latestOnly } from "../lib.js";

// A fake async function whose replies resolve when the test says so.
function deferredFn() {
  const pending = [];
  const fn = (q) => new Promise((resolve) => pending.push({ q, resolve }));
  return { fn, reply: (i, v) => pending[i].resolve(v) };
}

test("latestOnly marks an older reply that arrives last as not current", async () => {
  const d = deferredFn();
  const search = latestOnly(d.fn);
  const first = search("mar");
  const second = search("marina");
  d.reply(1, "new");
  d.reply(0, "old");
  assert.deepEqual(await second, { current: true, value: "new" });
  assert.deepEqual(await first, { current: false, value: "old" });
});

test("latestOnly: cancel() makes a pending reply stale", async () => {
  const d = deferredFn();
  const search = latestOnly(d.fn);
  const p = search("mar");
  search.cancel();
  d.reply(0, "late");
  assert.equal((await p).current, false);
});

test("latestOnly passes arguments through and keeps working after cancel", async () => {
  const search = latestOnly(async (a, b) => a + b);
  search.cancel();
  assert.deepEqual(await search(2, 3), { current: true, value: 5 });
});

test("latestOnly lets errors from the wrapped function through", async () => {
  const search = latestOnly(async () => { throw new Error("offline"); });
  await assert.rejects(search(), /offline/);
});
