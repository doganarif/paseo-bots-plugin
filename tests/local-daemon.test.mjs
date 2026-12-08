import { strict as assert } from "node:assert";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os, { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isOwnAddress, localDaemon } from "../server/schedules.ts";

test("daemon discovery accepts this machine's own interface addresses", () => {
  for (const { address, family } of Object.values(networkInterfaces()).flat()) {
    assert.ok(isOwnAddress((family === "IPv6" ? `[${address}]` : address) + ":6767"), address);
  }
  assert.equal(isOwnAddress("192.0.2.1:6767"), false);
  assert.equal(isOwnAddress("unix:///tmp/paseo.sock"), false);
});

test("daemon discovery compares equivalent spellings of local IPv6 addresses", (t) => {
  const interfaces = t.mock.method(os, "networkInterfaces");
  t.after(() => {
    interfaces.mock.restore();
    syncBuiltinESMExports();
  });
  const compressed = "fd12:3456::ab";
  const expanded = "FD12:3456:0000:0000:0000:0000:0000:00AB";
  for (const [local, reported] of [[compressed, expanded], [expanded, compressed]]) {
    interfaces.mock.mockImplementation(() => ({
      test: [{ address: local, family: "IPv6" }],
    }));
    syncBuiltinESMExports();
    assert.ok(isOwnAddress(`[${reported}]:6767`));
    assert.equal(isOwnAddress("[fd12:3456::ac]:6767"), false);
  }
});

test("daemon discovery runs the Windows Paseo shim and forwards the home path", async (t) => {
  const bin = await mkdtemp(join(tmpdir(), "paseo-cli-"));
  t.after(() => rm(bin, { recursive: true, force: true }));

  const home = "Bot Home & QA";
  const status = JSON.stringify({ listen: "192.0.2.1:1234" });
  const shim = join(bin, "paseo.cmd");
  const reader = join(bin, "status.cjs");
  await writeFile(reader, `
    require("node:assert/strict").deepEqual(process.argv.slice(2), ["daemon", "status", "--home", ${JSON.stringify(home)}, "--json"]);
    console.log(${JSON.stringify(status)});
  `);
  await writeFile(shim, `@"${process.execPath}" "${reader}" %*\r\n`);

  const env = { PATH: bin, PATHEXT: ".cmd" };
  if (process.platform !== "win32") {
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    t.after(() => Object.defineProperty(process, "platform", platform));
    Object.defineProperty(process, "platform", { value: "win32" });

    // On Unix, check the command handed to cmd.exe. Windows runs the shim above.
    env.ComSpec = join(bin, "cmd.exe");
    await writeFile(env.ComSpec, `#!/bin/sh
case "$*" in
  '/d /s /c "${shim} daemon status --home ^"Bot^ Home^ ^&^ QA^" --json"') printf '%s\\n' '${status}' ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
  }
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }

  // The status response is deliberately nonlocal, so the test needs no daemon.
  await assert.rejects(localDaemon(home)(() => assert.fail("must reject a nonlocal endpoint")), {
    message: "SCHEDULE_HOST_UNAVAILABLE",
  });
});
