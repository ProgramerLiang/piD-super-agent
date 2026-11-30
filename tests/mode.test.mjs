import test from "node:test";
import assert from "node:assert/strict";

import { CTX, createActions, fakeRuntime, hostError, makeStore, receipt } from "./helpers.mjs";

async function setup(overrides = {}) {
  const { store } = await makeStore();
  const runtime = fakeRuntime({ store, ...overrides });
  return { store, runtime, actions: createActions(runtime) };
}

const creates = (runtime) => runtime.calls.filter((entry) => entry.kind === "operation" && entry.operation === "session/create");
const collaborations = (runtime) => runtime.calls.filter((entry) => entry.kind === "call");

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

test("a delivery failure with no mode bound stays a plain DELIVERY_FAILED", async () => {
  const { actions } = await setup({
    invokeOperation: { "session/create": () => ({ session: { id: "worker-6" } }) },
    call: {
      send: () => {
        throw new Error("PERMISSION_DENIED: session communication requires Agent mode");
      },
    },
  });

  await assert.rejects(
    actions.execute({ action: "spawnIn", task: "t", projectPath: "/work/a" }, CTX),
    (error) => error.code === "DELIVERY_FAILED" && error.details.cause !== "MODE_NOT_AGENT",
  );
});
