"use strict";

/**
 * The orchestrator workspace bootstrap.
 *
 * The host core compares `sessions.mode` byte for byte against the literal
 * `"agent"` before it will let a session delegate or be delegated to, so an
 * orchestrator session cannot live in a custom mode: it stays in `agent` mode
 * and gets its orchestrator persona from the project-level custom system prompt
 * directory (`<workspaceRoot>/.pi`), i.e. `<workspaceRoot>/.pi/APPEND_SYSTEM.md`.
 *
 * That file is the only thing this module writes. The write is idempotent: an
 * existing file is never overwritten, whether or not it carries the marker.
 *
 * The filesystem is reached through Node directly because `pi.fs` is rooted at
 * the plugin workspace (writes outside it fail with `path escapes the plugin's
 * root`), while a plugin module is loaded with `createRequire` and therefore has
 * `node:fs`. Every path is derived from one explicit root, and the only file
 * touched is `<dir>/.pi/APPEND_SYSTEM.md`.
 */

// The first line of a file this module generated. An existing file without it
// is somebody else's file and is left byte-identical.
const MARKER = "<!-- pi-orchestrator:generated -->";
const PI_DIR = ".pi";
const APPEND_FILE = "APPEND_SYSTEM.md";
const FRONTMATTER = "---";
const DEFAULT_DIR_NAME = "orchestration";
const MODE_TEMPLATE = "orchestrator/mode.md";
const MAX_TEMPLATE_BYTES = 1_048_576;

function bootstrapError(code, message, details) {
  return Object.assign(new Error(message), { code, ...(details ? { details } : {}) });
}

/**
 * The body of a mode template: everything after the closing `---` of a leading
 * frontmatter block. `permission: agent` in that frontmatter only affects the
 * JS-side tool whitelist, so it is not carried into the project prompt.
 */
function stripFrontmatter(source) {
  const normalized = String(source ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  let body = normalized;
  if (lines[0]?.trim() === FRONTMATTER) {
    let end = -1;
    for (let index = 1; index < lines.length; index += 1) {
      if (lines[index].trim() === FRONTMATTER) {
        end = index;
        break;
      }
    }
    if (end === -1) {
      throw bootstrapError(
        "BOOTSTRAP_TEMPLATE_INVALID",
        "mode template opens a '---' frontmatter block that is never closed",
      );
    }
    body = lines.slice(end + 1).join("\n");
  }
  const trimmed = body.replace(/^[ \t]*\n+/, "").replace(/\s+$/, "");
  if (!trimmed) {
    throw bootstrapError("BOOTSTRAP_TEMPLATE_EMPTY", "mode template has no body after its frontmatter");
  }
  return trimmed;
}

/** One spelling for "the same directory": resolved, without a trailing separator. */
function normalizeDir(value, path) {
  if (typeof value !== "string" || !value.trim()) return "";
  const resolved = path.resolve(value.trim());
  return resolved.length > 1 ? resolved.replace(/[\\/]+$/, "") : resolved;
}

function createBootstrap(deps = {}) {
  // Injected in tests; the plugin process has `node:fs` through createRequire.
  const fs = deps.fs || require("node:fs");
  const path = deps.path || require("node:path");
  const homedir = deps.homedir || require("node:os").homedir;
  const pluginDir = deps.pluginDir || __dirname;

  function defaultDir() {
    return path.join(homedir(), DEFAULT_DIR_NAME);
  }

  /**
   * The persona source: the installed mode template first, so a user edit of
   * `~/.pi/modes/orchestrator/mode.md` is what lands in the project prompt, and
   * the copy shipped next to this module as the fallback when the mode is not
   * installed.
   */
  function templateCandidates() {
    return [
      { source: "mode", path: path.join(homedir(), ".pi", "modes", MODE_TEMPLATE) },
      { source: "bundled", path: path.join(pluginDir, "modes", MODE_TEMPLATE) },
    ];
  }

  function readTemplate() {
    const candidates = templateCandidates();
    for (const candidate of candidates) {
      let stat;
      try {
        stat = fs.statSync(candidate.path);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      if (stat.size > MAX_TEMPLATE_BYTES) {
        throw bootstrapError(
          "BOOTSTRAP_TEMPLATE_INVALID",
          `mode template is larger than ${MAX_TEMPLATE_BYTES} bytes: ${candidate.path}`,
          { template: candidate.path },
        );
      }
      let text;
      try {
        text = fs.readFileSync(candidate.path, "utf8");
      } catch (error) {
        throw bootstrapError(
          "BOOTSTRAP_TEMPLATE_UNREADABLE",
          `cannot read mode template ${candidate.path}: ${String(error?.message || error).slice(0, 300)}`,
          { template: candidate.path, cause: error?.code || "UNKNOWN" },
        );
      }
      return { text, source: candidate.source, path: candidate.path };
    }
    throw bootstrapError(
      "BOOTSTRAP_TEMPLATE_MISSING",
      `no mode template found; looked in ${candidates.map((item) => item.path).join(", ")}`,
      { candidates: candidates.map((item) => item.path) },
    );
  }

  /**
   * Create `<dir>/.pi/APPEND_SYSTEM.md` when it does not exist. An existing file
   * is read back and reported, never rewritten: a file without the marker is
   * the user's own file and stays byte-identical.
   */
  function ensureAppendSystem(dir) {
    const target = path.join(dir, PI_DIR, APPEND_FILE);
    // Read and validate the template before touching the disk, so a missing
    // template leaves no empty directory behind.
    const template = readTemplate();
    const body = stripFrontmatter(template.text);
    const content = `${MARKER}\n${body}\n`;
    let existing;
    try {
      existing = fs.readFileSync(target, "utf8");
    } catch (error) {
      if (error?.code !== "ENOENT") {
        throw bootstrapError(
          "BOOTSTRAP_READ_FAILED",
          `cannot read ${target}: ${String(error?.message || error).slice(0, 300)}`,
          { path: target, cause: error?.code || "UNKNOWN" },
        );
      }
    }
    const base = {
      path: target,
      source: template.source,
      templatePath: template.path,
    };
    if (existing !== undefined) {
      return {
        ...base,
        created: false,
        hasMarker: existing.includes(MARKER),
        kept: true,
        bytes: Buffer.byteLength(existing),
        note: existing.includes(MARKER)
          ? "already generated: kept as is, not overwritten"
          : `already exists without the ${MARKER} marker: kept byte for byte, not overwritten`,
      };
    }
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // `wx` makes the create atomic: a concurrent bootstrap loses the race with
      // EEXIST instead of overwriting the winner's file.
      fs.writeFileSync(target, content, { encoding: "utf8", flag: "wx" });
    } catch (error) {
      if (error?.code === "EEXIST") {
        // Lost the race; report the file as pre-existing rather than claiming a write.
        const raced = fs.readFileSync(target, "utf8");
        return {
          ...base,
          created: false,
          hasMarker: raced.includes(MARKER),
          kept: true,
          bytes: Buffer.byteLength(raced),
          note: "created concurrently by another bootstrap: kept as is",
        };
      }
      throw bootstrapError(
        "BOOTSTRAP_WRITE_FAILED",
        `cannot write ${target}: ${String(error?.message || error).slice(0, 300)}`,
        { path: target, cause: error?.code || "UNKNOWN" },
      );
    }
    return {
      ...base,
      created: true,
      hasMarker: true,
      kept: false,
      bytes: Buffer.byteLength(content),
      note: "created",
    };
  }

  /**
   * Run the file half of the bootstrap for one workspace directory. Sessions are
   * the caller's business: this module never talks to the host.
   */
  function run(args = {}) {
    const requested = typeof args.dir === "string" ? args.dir.trim() : "";
    if (requested && !path.isAbsolute(requested)) {
      throw bootstrapError("BOOTSTRAP_DIR_INVALID", `orchestration directory must be absolute: ${requested}`);
    }
    const dir = requested ? path.resolve(requested) : defaultDir();
    return { dir, appendSystemMd: ensureAppendSystem(dir) };
  }

  return { run, ensureAppendSystem, defaultDir, readTemplate, templateCandidates, normalizeDir: (value) => normalizeDir(value, path) };
}

module.exports = {
  APPEND_FILE,
  DEFAULT_DIR_NAME,
  MARKER,
  PI_DIR,
  createBootstrap,
  normalizeDir: (value, path) => normalizeDir(value, path || require("node:path")),
  stripFrontmatter,
};
