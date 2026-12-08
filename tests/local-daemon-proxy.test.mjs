import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { connect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { WebSocketServer } from "ws";
import { localDaemon } from "../server/schedules.ts";

test("localDaemon honors inherited proxy routing on the WebSocket connection", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "paseo-proxy-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const host = Object.values(networkInterfaces()).flat().find(
    (entry) => entry?.family === "IPv4" && !entry.internal,
  )?.address ?? "127.0.0.1";
  const daemon = new WebSocketServer({ host, port: 0, path: "/ws" });
  await once(daemon, "listening");
  t.after(() => new Promise((resolve) => daemon.close(resolve)));
  const port = daemon.address().port;
  const endpoint = host + ":" + port;
  let handshakes = 0;
  daemon.on("connection", (ws) => ws.once("message", (frame) => {
    assert.equal(JSON.parse(frame).type, "hello");
    handshakes++;
    ws.send(JSON.stringify({
      type: "session", message: { type: "status", payload: { status: "server_info", serverId: "test" } },
    }));
  }));

  // Keep daemon discovery on the normal CLI path, isolated from the user's daemon.
  const status = JSON.stringify({ listen: endpoint });
  if (process.platform === "win32") {
    await writeFile(join(home, "paseo.cmd"), "@echo " + status + "\r\n");
  } else {
    await writeFile(join(home, "paseo"), "#!/bin/sh\necho '" + status + "'\n", { mode: 0o700 });
  }
  process.env.PATH = home + delimiter + process.env.PATH;
  // Node's test runner isolates this file in its own process.
  for (const key of Object.keys(process.env)) {
    if (/^(https?|all|no|wss?)_proxy$/i.test(key)) delete process.env[key];
  }

  let tunnels = 0;
  let rejectTunnel = false;
  const proxy = createServer();
  proxy.on("connect", (req, downstream, head) => {
    assert.equal(req.url, endpoint);
    tunnels++;
    if (rejectTunnel) {
      downstream.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
      return;
    }
    const upstream = connect(port, host, () => {
      downstream.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.write(head);
      downstream.pipe(upstream).pipe(downstream);
    });
    downstream.on("close", () => upstream.destroy());
    upstream.on("close", () => downstream.destroy());
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  t.after(() => new Promise((resolve) => proxy.close(resolve)));
  const proxyUrl = "http://127.0.0.1:" + proxy.address().port;
  const dial = () => localDaemon(home)(async (client) => assert.ok(client.isConnected));

  for (const key of ["HTTP_PROXY", "https_proxy", "ALL_PROXY"]) {
    process.env[key] = proxyUrl;
    const before = tunnels;
    await dial();
    assert.equal(tunnels, before + 1, key);
    delete process.env[key];
  }
  assert.equal(handshakes, 3);

  process.env.http_proxy = proxyUrl;
  process.env.no_proxy = endpoint;
  await dial();
  assert.equal(tunnels, 3);
  assert.equal(handshakes, 4);

  delete process.env.no_proxy;
  rejectTunnel = true;
  await assert.rejects(dial);
  assert.equal(tunnels, 4);
  assert.equal(handshakes, 4, "a rejected proxy must not be bypassed");
});
