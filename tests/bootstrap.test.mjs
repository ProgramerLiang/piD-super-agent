import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

import { CTX, createActions, fakeRuntime, hostError, makeStore } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { MARKER, createBootstrap, stripFrontmatter } = require("../bootstrap.js");

const MODE_TEMPLATE = `---
id: orchestrator
name: 编排者
permission: agent
---

# Orchestrator

You decompose, delegate, review and report. You never execute.
`;

function tempDir(t, prefix = "pi-bootstrap-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A fake home with the mode template installed the way the plugin installs it. */
function fakeHome(t, { mode = MODE_TEMPLATE, installMode = true } = {}) {
  const home = tempDir(t, "pi-home-");
  if (installMode) {
    const dir = path.join(home, ".pi", "modes", "orchestrator");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "mode.md"), mode);
  }
  return home;
}

const targetFile = (home) => path.join(home, "orchestration", ".pi", "APPEND_SYSTEM.md");
const operations = (runtime) => runtime.calls.filter((entry) => entry.kind === "operation");
const operationNames = (runtime) => operations(runtime).map((entry) => entry.operation);

async function setup(t, overrides = {}, { installMode = true } = {}) {
  const home = fakeHome(t, { installMode });
  const { store } = await makeStore();
  const runtime = fakeRuntime({
    store,
    invokeOperation: { "session/list": () => ({ sessions: [] }) },
    ...overrides,
  });
  const actions = createActions(runtime, { homedir: () => home });
  return { store, runtime, actions, home, dir: path.join(home, "orchestration") };
}

test("bootstrap writes the mode body with the generated marker on first run", (t) => {
  const home = fakeHome(t);
  const result = createBootstrap({ homedir: () => home }).run({});

  assert.equal(result.dir, path.join(home, "orchestration"));
  assert.equal(result.appendSystemMd.created, true);
  assert.equal(result.appendSystemMd.hasMarker, true);
  assert.equal(result.appendSystemMd.source, "mode");
  assert.equal(result.appendSystemMd.path, targetFile(home));

  const written = fs.readFileSync(targetFile(home), "utf8");
  const lines = written.split("\n");
  // The marker is the first line, so a later run can recognise its own file.
  assert.equal(lines[0], MARKER);
  assert.equal(written, `${MARKER}\n${stripFrontmatter(MODE_TEMPLATE)}\n`);
  // Frontmatter belongs to the mode file, not to the project prompt.
  assert.ok(!written.includes("permission: agent"));
  assert.ok(!written.includes("id: orchestrator"));
  assert.ok(written.includes("# Orchestrator"));
});

test("a second bootstrap leaves the generated file byte-identical", (t) => {
  const home = fakeHome(t);
  const bootstrap = createBootstrap({ homedir: () => home });
  bootstrap.run({});
  const first = fs.readFileSync(targetFile(home), "utf8");

  const again = bootstrap.run({});

  assert.equal(again.appendSystemMd.created, false);
  assert.equal(again.appendSystemMd.hasMarker, true);
  assert.equal(again.appendSystemMd.kept, true);
  assert.match(again.appendSystemMd.note, /not overwritten/);
  assert.equal(fs.readFileSync(targetFile(home), "utf8"), first);
});

test("an existing file without the marker is kept byte for byte and reported", (t) => {
  const home = fakeHome(t);
  const target = targetFile(home);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const mine = "# 我自己的编排规则\n\n不要覆盖我。\n";
  fs.writeFileSync(target, mine);

  const result = createBootstrap({ homedir: () => home }).run({});

  assert.equal(result.appendSystemMd.created, false);
  assert.equal(result.appendSystemMd.hasMarker, false);
  assert.equal(result.appendSystemMd.kept, true);
  assert.match(result.appendSystemMd.note, /without the .* marker/);
  assert.equal(fs.readFileSync(target, "utf8"), mine);
});

test("the bundled template is used when the mode is not installed", (t) => {
  const home = fakeHome(t, { installMode: false });

  const result = createBootstrap({ homedir: () => home }).run({});

  assert.equal(result.appendSystemMd.source, "bundled");
  assert.equal(result.appendSystemMd.created, true);
  const bundled = fs.readFileSync(path.join(process.cwd(), "modes", "orchestrator", "mode.md"), "utf8");
  assert.equal(fs.readFileSync(targetFile(home), "utf8"), `${MARKER}\n${stripFrontmatter(bundled)}\n`);
});

test("a missing template is a coded failure that writes nothing", (t) => {
  const home = fakeHome(t, { installMode: false });
  const empty = tempDir(t, "pi-plugin-");

  assert.throws(
    () => createBootstrap({ homedir: () => home, pluginDir: empty }).run({}),
    (error) => error.code === "BOOTSTRAP_TEMPLATE_MISSING",
  );
  // No half-prepared workspace: the directory is not created before the template is read.
  assert.equal(fs.existsSync(path.join(home, "orchestration")), false);
});

test("stripFrontmatter drops the frontmatter and refuses an unclosed block", () => {
  assert.equal(stripFrontmatter(MODE_TEMPLATE), "# Orchestrator\n\nYou decompose, delegate, review and report. You never execute.");
  assert.equal(stripFrontmatter("no frontmatter here\n"), "no frontmatter here");
  assert.throws(
    () => stripFrontmatter("---\nid: broken\n"),
    (error) => error.code === "BOOTSTRAP_TEMPLATE_INVALID",
  );
  assert.throws(
    () => stripFrontmatter("---\nid: empty\n---\n\n"),
    (error) => error.code === "BOOTSTRAP_TEMPLATE_EMPTY",
  );
});

test("a relative orchestration directory is refused", (t) => {
  const home = fakeHome(t);

  assert.throws(
    () => createBootstrap({ homedir: () => home }).run({ dir: "orchestration" }),
    (error) => error.code === "BOOTSTRAP_DIR_INVALID",
  );
});

test("bootstrap creates an agent-mode session in the workspace, then opens it", async (t) => {
  const { runtime, actions, dir } = await setup(t, {
    invokeOperation: {
      "session/list": () => ({ sessions: [] }),
      "session/create": ([input]) => {
        assert.equal(input.projectPath, dir);
        assert.equal(input.mode, "agent");
        assert.equal(input.title, "Orchestrator");
        return { session: { id: "orch-1", projectPath: input.projectPath, mode: "agent" } };
      },
      "session/open": ([sessionId]) => ({ sessionId }),
    },
  });

  const result = await actions.execute({ action: "bootstrap" }, CTX);

  assert.equal(result.action, "bootstrap");
  assert.equal(result.dir, dir);
  assert.equal(result.appendSystemMd.created, true);
  assert.equal(result.appendSystemMd.hasMarker, true);
  assert.deepEqual(result.session, {
    id: "orch-1", reused: false, mode: "agent", wantedMode: "agent", opened: true,
  });
  assert.deepEqual(operationNames(runtime), ["session/list", "session/create", "session/open"]);
  // session/open takes one positional Session ID, not an object.
  assert.deepEqual(operations(runtime)[2].args, ["orch-1"]);
});

test("the session already bound to the directory is reused and only focused", async (t) => {
  const { runtime, actions, dir } = await setup(t, {
    invokeOperation: {
      // A trailing separator is the same directory and must not create a second session.
      "session/list": () => ({
        sessions: [
          { id: "other", projectPath: "/work/other", mode: "agent" },
          { id: "orch-7", projectPath: `${dir}/`, mode: "agent" },
        ],
      }),
      "session/open": ([sessionId]) => ({ sessionId }),
    },
  });

  const result = await actions.execute({ action: "bootstrap" }, CTX);

  assert.equal(result.session.id, "orch-7");
  assert.equal(result.session.reused, true);
  assert.equal(result.session.opened, true);
  // No session/create at all: that is what makes a repeat call idempotent.
  assert.deepEqual(operationNames(runtime), ["session/list", "session/open"]);
  assert.equal(result.warnings, undefined);
});

test("a refused session/list is reported instead of a guessed duplicate session", async (t) => {
  const { runtime, actions } = await setup(t, {
    invokeOperation: {
      "session/list": () => {
        throw hostError("PERMISSION_DENIED", "plugin is not active in this project");
      },
      "session/open": ([sessionId]) => ({ sessionId }),
    },
  });

  await assert.rejects(
    () => actions.execute({ action: "bootstrap" }, CTX),
    (error) => {
      assert.equal(error.code, "BOOTSTRAP_SESSION_LOOKUP_FAILED");
      assert.equal(error.details.cause, "PERMISSION_DENIED");
      // The file half still happened and is reported with the failure.
      assert.equal(error.details.appendSystemMd.created, true);
      return true;
    },
  );
  // Nothing was created, so the failure cannot have produced a second orchestrator.
  assert.deepEqual(operationNames(runtime), ["session/list"]);
});

test("a refused session/create surfaces its own code", async (t) => {
  const { actions } = await setup(t, {
    invokeOperation: {
      "session/list": () => ({ sessions: [] }),
      "session/create": () => {
        throw hostError("PERMISSION_DENIED", "workers may message existing sessions but cannot create further workers");
      },
    },
  });

  await assert.rejects(
    () => actions.execute({ action: "bootstrap" }, CTX),
    (error) => {
      assert.equal(error.code, "BOOTSTRAP_SESSION_FAILED");
      assert.equal(error.details.cause, "PERMISSION_DENIED");
      assert.match(error.message, /session\/create was refused/);
      return true;
    },
  );
});

test("a session created in a non-agent mode is refused, because it could not delegate", async (t) => {
  const { actions } = await setup(t, {
    invokeOperation: {
      "session/list": () => ({ sessions: [] }),
      "session/create": () => ({ session: { id: "orch-9", mode: "plan" } }),
    },
  });

  await assert.rejects(
    () => actions.execute({ action: "bootstrap" }, CTX),
    (error) => {
      assert.equal(error.code, "BOOTSTRAP_MODE_REJECTED");
      assert.equal(error.details.mode, "plan");
      return true;
    },
  );
});

test("open: false skips session/open", async (t) => {
  const { runtime, actions } = await setup(t, {
    invokeOperation: {
      "session/list": () => ({ sessions: [{ id: "orch-3", projectPath: "PLACEHOLDER", mode: "agent" }] }),
      "session/create": () => ({ session: { id: "orch-4", mode: "agent" } }),
      "session/open": () => {
        throw new Error("session/open must not be called");
      },
    },
  });
  // The placeholder row must not match, so this also proves the filter is exact.
  const result = await actions.execute({ action: "bootstrap", open: false }, CTX);
  assert.notEqual(result.session.id, "orch-3");

  const listCalls = operations(runtime).filter((entry) => entry.operation === "session/list");
  assert.equal(listCalls.length, 1);
  assert.equal(result.session.opened, false);
});

test("a failed session/open is reported without losing the session id", async (t) => {
  const { actions } = await setup(t, {
    invokeOperation: {
      "session/list": () => ({ sessions: [{ id: "orch-3", projectPath: "PLACEHOLDER", mode: "agent" }] }),
      "session/create": () => ({ session: { id: "orch-4", mode: "agent" } }),
      "session/open": () => {
        throw hostError("UNSUPPORTED", "no session/open in this build");
      },
    },
  });

  const result = await actions.execute({ action: "bootstrap", open: true }, CTX);

  // The placeholder path does not resolve under the fake home, so a session is created.
  assert.equal(result.session.opened, false);
  assert.deepEqual(result.session.openError, { code: "UNSUPPORTED", message: "no session/open in this build" });
  assert.equal(result.warnings.length, 1);
  assert.ok(result.session.id);
});

test("a non-boolean open is an argument error", async (t) => {
  const { runtime, actions } = await setup(t);

  await assert.rejects(
    () => actions.execute({ action: "bootstrap", open: "yes" }, CTX),
    (error) => error.code === "INVALID_ARGUMENT",
  );
  // Refused before the host is touched.
  assert.equal(runtime.calls.length, 0);
});

test("the receipt names the directory and whether the file was created", async (t) => {
  const { actions, home } = await setup(t, {
    invokeOperation: {
      "session/list": () => ({ sessions: [] }),
      "session/create": () => ({ session: { id: "orch-2" } }),
      "session/open": () => ({}),
    },
  });

  const first = await actions.execute({ action: "bootstrap" }, CTX);
  const second = await actions.execute({ action: "bootstrap" }, CTX);

  assert.equal(first.appendSystemMd.path, targetFile(home));
  assert.equal(first.appendSystemMd.created, true);
  assert.equal(second.appendSystemMd.created, false);
  assert.equal(second.appendSystemMd.kept, true);
  assert.equal(fs.readFileSync(targetFile(home), "utf8").startsWith(MARKER), true);
});
