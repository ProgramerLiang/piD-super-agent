import test from "node:test";
import assert from "node:assert/strict";

import { CTX, createActions, fakeRuntime, hostError, makeStore, receipt } from "./helpers.mjs";

async function setup(overrides = {}, actionOptions = {}) {
  const { store } = await makeStore();
  const runtime = fakeRuntime({ store, ...overrides });
  return { store, runtime, actions: createActions(runtime, actionOptions) };
}

const creates = (runtime) => runtime.calls.filter((entry) => entry.kind === "operation" && entry.operation === "session/create");
const lists = (runtime) => runtime.calls.filter((entry) => entry.kind === "operation" && entry.operation === "session/list");
const collaborations = (runtime) => runtime.calls.filter((entry) => entry.kind === "call");
/** The host's refusal, verbatim: it never says which of the two sessions it is. */
const modeRefusal = () => new Error("PERMISSION_DENIED: session communication requires Agent mode");

test("spawnIn binds no mode unless the caller names one", async () => {
  const { runtime, actions } = await setup({
    invokeOperation: { "session/create": () => ({ session: { id: "worker-1" } }) },
    call: { send: () => receipt("worker-1") },
  });

  const result = await actions.execute({ action: "spawnIn", task: "t", projectPath: "/work/a" }, CTX);

  const [create] = creates(runtime);
  assert.equal("mode" in create.args[0], false, "session/create must not carry a mode key");
  assert.deepEqual(result.mode, { requested: null, applied: null }, "nothing was requested, so nothing was bound");
});

test("workerMode opts out of any mode binding", async () => {
  for (const value of ["agent", "default", "none"]) {
    const { runtime, actions } = await setup({
      invokeOperation: { "session/create": () => ({ session: { id: "worker-1" } }) },
      call: { send: () => receipt("worker-1") },
    });

    const result = await actions.execute(
      { action: "spawnIn", task: "t", projectPath: "/work/a", workerMode: value },
      CTX,
    );

    const [create] = creates(runtime);
    assert.equal("mode" in create.args[0], false, `${value} must not send a mode key`);
    assert.deepEqual(result.mode, { requested: null, applied: null });
  }
});

test("workerMode passes a caller-chosen mode id through", async () => {
  const { runtime, actions } = await setup({
    invokeOperation: { "session/create": () => ({ session: { id: "worker-1" } }) },
    call: { send: () => receipt("worker-1") },
  });

  const result = await actions.execute(
    { action: "spawnIn", task: "t", projectPath: "/work/a", workerMode: "reviewer" },
    CTX,
  );

  assert.equal(creates(runtime)[0].args[0].mode, "reviewer");
  assert.deepEqual(result.mode, { requested: "reviewer", applied: "reviewer" });
});

test("a mode id the host would refuse is rejected before any host call", async () => {
  for (const value of ["Worker", "1worker", "wo rker", "a".repeat(41)]) {
    const { runtime, actions } = await setup({ call: { spawn: () => receipt() } });

    await assert.rejects(
      actions.execute({ action: "spawnIn", task: "t", projectPath: "/work/a", workerMode: value }, CTX),
      (error) => {
        assert.equal(error.code, "INVALID_ARGUMENT");
        assert.equal(error.details.workerMode, value);
        return true;
      },
      `workerMode ${JSON.stringify(value)} must be refused`,
    );
    assert.equal(runtime.calls.length, 0);
  }
});

test("a mode that is not installed falls back to no mode instead of failing", async () => {
  const { runtime, actions } = await setup({
    invokeOperation: {
      "session/create": ([input]) => {
        if (input.mode) throw hostError("MODE_NOT_FOUND", `Mode "${input.mode}" is not available`);
        return { session: { id: "worker-2" } };
      },
    },
    call: { send: () => receipt("worker-2") },
  });

  const result = await actions.execute(
    { action: "spawnIn", task: "t", projectPath: "/work/a", workerMode: "worker" },
    CTX,
  );

  assert.equal(creates(runtime).length, 2, "one refused create, one retry");
  assert.equal(creates(runtime)[0].args[0].mode, "worker");
  assert.equal("mode" in creates(runtime)[1].args[0], false);
  assert.deepEqual(result.mode, {
    requested: "worker", applied: null, fallback: "agent", reason: "mode-not-installed",
  });
  assert.equal(result.sessionId, "worker-2");
  assert.equal(result.accepted, true);
});

test("a MODE_NOT_FOUND message alone is enough to fall back", async () => {
  const { runtime, actions } = await setup({
    invokeOperation: {
      "session/create": ([input]) => {
        if (input.mode) throw hostError("INVALID_ARGUMENT", `Mode "${input.mode}" is not available`);
        return { session: { id: "worker-3" } };
      },
    },
    call: { send: () => receipt("worker-3") },
  });

  const result = await actions.execute(
    { action: "spawnIn", task: "t", projectPath: "/work/a", workerMode: "worker" },
    CTX,
  );

  assert.equal(creates(runtime).length, 2);
  assert.equal(result.mode.reason, "mode-not-installed");
});

test("any other create failure is not retried", async () => {
  const { runtime, actions } = await setup({
    invokeOperation: {
      "session/create": () => {
        throw hostError("INVALID_ARGUMENT", "project not found: /work/a");
      },
    },
  });

  await assert.rejects(
    actions.execute({ action: "spawnIn", task: "t", projectPath: "/work/a" }, CTX),
    (error) => error.code === "SPAWN_IN_FAILED" && error.details.cause === "INVALID_ARGUMENT",
  );

  assert.equal(creates(runtime).length, 1, "a non-mode failure must not be retried");
  assert.equal(collaborations(runtime).length, 0);
});

test("a failed mode-less retry still reports the create failure", async () => {
  const { runtime, actions } = await setup({
    invokeOperation: {
      "session/create": () => {
        throw hostError("MODE_NOT_FOUND", 'Mode "worker" is not available');
      },
    },
  });

  await assert.rejects(
    actions.execute({ action: "spawnIn", task: "t", projectPath: "/work/a", workerMode: "worker" }, CTX),
    (error) => error.code === "SPAWN_IN_FAILED" && error.details.cause === "MODE_NOT_FOUND",
  );
  assert.equal(creates(runtime).length, 2);
});

test("the ordinary spawn reports that it cannot bind a mode", async () => {
  const { runtime, actions } = await setup({ call: { spawn: () => receipt("worker-4") } });

  const plain = await actions.execute({ action: "spawn", task: "t" }, CTX);
  assert.equal("mode" in plain, false, "spawn has no mode to report");

  const degraded = await actions.execute({ action: "spawnIn", task: "t", workerMode: "worker" }, CTX);
  assert.equal(degraded.spawned, "spawn");
  assert.equal(degraded.degraded, "spawn-no-project-path");
  assert.deepEqual(degraded.mode, { requested: "worker", applied: null, reason: "spawn-has-no-mode" });
  assert.equal(runtime.calls.filter((entry) => entry.kind === "operation").length, 0);
});

test("a host that refuses non-agent sessions names the mode as the cause", async () => {
  const { runtime, actions } = await setup({
    invokeOperation: { "session/create": () => ({ session: { id: "worker-5" } }) },
    call: {
      send: () => {
        throw new Error("PERMISSION_DENIED: session communication requires Agent mode");
      },
    },
  });

  await assert.rejects(
    actions.execute({ action: "spawnIn", task: "t", projectPath: "/work/a", workerMode: "worker" }, CTX),
    (error) => {
      assert.equal(error.code, "DELIVERY_FAILED");
      assert.equal(error.details.cause, "MODE_NOT_AGENT");
      assert.match(error.message, /mode is "worker"/);
      assert.match(error.message, /workerMode:"agent"/);
      return true;
    },
  );
});

test("a bare refusal from a sender the host will not read still names both sides", async () => {
  const { runtime, actions } = await setup({
    invokeOperation: { "session/create": () => ({ session: { id: "worker-6" } }) },
    call: { send: () => { throw modeRefusal(); } },
  });

  await assert.rejects(
    actions.execute({ action: "spawnIn", task: "t", projectPath: "/work/a" }, CTX),
    (error) => {
      assert.equal(error.code, "DELIVERY_FAILED", "the delivery is what failed");
      assert.equal(error.details.cause, "MODE_NOT_AGENT_UNKNOWN", "no mode is known, so neither side is blamed");
      assert.equal(error.details.senderMode, null);
      assert.equal(error.details.targetMode, null);
      assert.match(error.message, /both have to be in the built-in "agent" mode/);
      return true;
    },
  );
  assert.equal(lists(runtime).length, 1, "the diagnosis looked once and its failure stayed silent");
});

test("a custom-mode sender is named when the host refuses a spawn", async () => {
  const { runtime, actions } = await setup({
    invokeOperation: {
      "session/list": () => ({ sessions: [{ id: "main-session", projectPath: "/work/a", mode: "spawner" }] }),
    },
    call: { spawn: () => { throw modeRefusal(); } },
  });

  await assert.rejects(
    actions.execute({ action: "spawn", task: "t" }, CTX),
    (error) => {
      assert.equal(error.code, "DELIVERY_FAILED");
      assert.equal(error.details.cause, "MODE_NOT_AGENT_SENDER");
      assert.equal(error.details.senderMode, "spawner");
      assert.match(error.message, /The sending session main-session cannot deliver a message: its mode is "spawner"/);
      assert.match(error.message, /the person running it has to switch it/);
      return true;
    },
  );
  assert.equal(lists(runtime).length, 1, "one directory read is enough to name the side");
});

test("a custom-mode sender is named when the host refuses a send", async () => {
  const { runtime, actions } = await setup({
    invokeOperation: {
      "session/list": () => ({
        sessions: [{ id: "main-session", mode: "planner" }, { id: "worker-7", mode: "agent" }],
      }),
    },
    call: {
      status: () => ({ status: "idle" }),
      send: () => { throw modeRefusal(); },
    },
  });

  await assert.rejects(
    actions.execute({ action: "send", sessionId: "worker-7", message: "m" }, CTX),
    (error) => {
      assert.equal(error.code, "DELIVERY_FAILED");
      assert.equal(error.details.cause, "MODE_NOT_AGENT_SENDER");
      assert.equal(error.details.senderMode, "planner");
      assert.equal(error.details.targetMode, "agent", "the readable target is reported as fine");
      assert.match(error.message, /The message was not delivered to session worker-7/);
      return true;
    },
  );
});

test("a target in a custom mode is named even when no workerMode was bound", async () => {
  const { store, runtime, actions } = await setup({
    invokeOperation: {
      "session/create": () => ({ session: { id: "worker-8" } }),
      "session/list": () => ({
        sessions: [{ id: "main-session", mode: "agent" }, { id: "worker-8", mode: "reviewer" }],
      }),
    },
    call: { send: () => { throw modeRefusal(); } },
  });

  await assert.rejects(
    actions.execute({ action: "spawnIn", task: "t", projectPath: "/work/a" }, CTX),
    (error) => {
      assert.equal(error.code, "DELIVERY_FAILED");
      assert.equal(error.details.cause, "MODE_NOT_AGENT");
      assert.deepEqual(
        [error.details.senderMode, error.details.targetMode],
        ["agent", "reviewer"],
        "a worker created without a mode is still diagnosed from the directory",
      );
      assert.match(error.message, /The target session worker-8 cannot receive a message: its mode is "reviewer"/);
      assert.match(error.message, /Switch that session back to the built-in "agent" mode/);
      assert.match(error.message, /workerMode:"agent"/, "the retry that fixes the worker is spelled out");
      return true;
    },
  );
  assert.match(String(store.get("worker-8")?.lastResult), /its mode is "reviewer"/, "the worker row carries the same advice");
  assert.equal(lists(runtime).length, 1);
});

test("a custom-mode worker is told why its report is refused", async () => {
  const { runtime, actions } = await setup({
    invokeOperation: {
      "session/list": () => ({
        sessions: [{ id: "worker-9", mode: "auditor" }, { id: "main-session", mode: "agent" }],
      }),
    },
    call: { send: () => { throw modeRefusal(); } },
  }, { notifyIntervalMs: 0 });

  await assert.rejects(
    actions.execute(
      { action: "notify", kind: "progress", text: "已处理 30%", sessionId: "main-session" },
      { sessionId: "worker-9", turnId: "worker-turn" },
    ),
    (error) => {
      assert.equal(error.details.cause, "MODE_NOT_AGENT_SENDER");
      assert.match(error.message, /The report was not delivered to session main-session/);
      assert.match(error.message, /its mode is "auditor"/);
      return true;
    },
  );
});

test("a successful dispatch never asks the directory for a mode", async () => {
  const { runtime, actions } = await setup({
    invokeOperation: {
      "session/create": ([input]) => {
        if (input.mode) throw hostError("MODE_NOT_FOUND", `Mode "${input.mode}" is not available`);
        return { session: { id: "worker-10" } };
      },
      // A sender in a custom mode is still not a reason to look on success.
      "session/list": () => ({ sessions: [{ id: "main-session", mode: "planner" }] }),
    },
    call: { send: () => receipt("worker-10") },
  });

  const result = await actions.execute(
    { action: "spawnIn", task: "t", projectPath: "/work/a", workerMode: "worker" },
    CTX,
  );

  assert.deepEqual(result.mode, { requested: "worker", applied: null, fallback: "agent", reason: "mode-not-installed" });
  assert.equal(result.accepted, true);
  assert.equal(result.sessionId, "worker-10");
  assert.equal(lists(runtime).length, 0, "the diagnosis only runs on a refusal");
});

test("an unrelated delivery failure is not relabelled as a mode problem", async () => {
  const { runtime, actions } = await setup({
    invokeOperation: { "session/list": () => ({ sessions: [{ id: "main-session", mode: "planner" }] }) },
    call: { send: () => { throw hostError("CONFLICT", "session is busy"); } },
  });

  await assert.rejects(
    actions.execute({ action: "send", sessionId: "worker-11", message: "m" }, CTX),
    (error) => error.code === "CONFLICT",
  );
  assert.equal(lists(runtime).length, 0);
});
