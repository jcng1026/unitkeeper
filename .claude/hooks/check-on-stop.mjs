#!/usr/bin/env node
// check-on-stop template version 3 (setup-verification compares this line to spot an outdated copy)
// Stop hook: when Claude says it is done, run the project's checks on the changed code.
// A failure sends Claude back to fix it; after `maxRounds` failures in a row it stops and hands over to you.
//
// Configure the checks in .claude/stop-checks.json (see the template next to this file).
// No dependencies: Node 18+ and git. Does nothing outside a git repository.

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const configPath = join(projectDir, ".claude", "stop-checks.json");
const KEEP_OUTPUT_CHARS = 200_000; // only the end of the output is shown, so don't hold more than this

const input = readStdinJson();
if (!existsSync(configPath)) process.exit(0);

let config;
try {
  config = JSON.parse(readFileSync(configPath, "utf8"));
} catch (err) {
  respond({ systemMessage: `Stop checks skipped: .claude/stop-checks.json is not valid JSON (${err.message}).` });
  process.exit(0);
}
const maxRounds = config.maxRounds ?? 3;
const ignore = config.ignore ?? [];

// 1. Which files changed? Nothing relevant changed → nothing to check.
const changed = changedFiles().filter((f) => !ignore.some((p) => matches(f, p)));
if (changed.length === 0) process.exit(0);

// 2. Same code as the last run that passed (or that we gave up on) → don't run again.
const fingerprint = fingerprintOf(changed);
const statePath = stateFile(input.session_id ?? "no-session");
const state = readState(statePath);
if (state.settled === fingerprint) process.exit(0);

// 3. Run the checks that apply, in order; stop at the first failure.
const skipped = [];
for (const check of config.checks ?? []) {
  if (check.paths && !changed.some((f) => check.paths.some((p) => matches(f, p)))) continue;
  if (check.requires && (await run(check.requires, 30)).code !== 0) {
    skipped.push(`${check.name}: ${check.requiresMessage ?? `"${check.requires}" failed`}`);
    continue;
  }
  const timeoutSeconds = check.timeoutSeconds ?? 300;
  const result = await run(check.run, timeoutSeconds);
  if (result.code === 0) continue;

  // Rounds count only while Claude keeps going because of this hook (stop_hook_active). A fresh stop, such
  // as a new request after you interrupted, starts again at round 1.
  const round = (input.stop_hook_active ? (state.failures ?? 0) : 0) + 1;
  const what = result.timedOut
    ? `timed out after ${timeoutSeconds}s (stopped it and everything it started)`
    : `failed (exit code ${result.code})`;
  const output = tail(result.output, 80);

  if (round > maxRounds) {
    writeState(statePath, { settled: fingerprint, failures: 0 });
    respond({
      systemMessage: `Stop checks: "${check.name}" still ${what} after ${maxRounds} rounds of fixes. Over to you.\n$ ${check.run}\n${tail(output, 20)}`,
    });
    process.exit(0);
  }

  writeState(statePath, { ...state, failures: round });
  respond({
    decision: "block",
    reason:
      `Check "${check.name}" ${what} (round ${round} of ${maxRounds}). Find and fix the root cause. ` +
      `Do not skip, weaken, delete or retry tests, and do not add sleeps. ` +
      `If you cannot fix it, say so and explain what you found.\n\n$ ${check.run}\n${output}`,
  });
  process.exit(0);
}

// 4. Everything that ran passed.
writeState(statePath, { settled: fingerprint, failures: 0 });
if (skipped.length) respond({ systemMessage: `Stop checks passed. Skipped — ${skipped.join("; ")}` });
process.exit(0);

// ---------------------------------------------------------------------------------------------------------

function readStdinJson() {
  try {
    return JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    return {};
  }
}

/**
 * Runs a shell command and resolves with { code, timedOut, output }. On timeout it kills the whole process
 * tree: killing only the shell would leave test runners, servers and browsers running.
 */
function run(command, timeoutSeconds) {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd: projectDir,
      shell: true,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32", // own process group, so the whole group can be killed
    });
    let output = "";
    let timedOut = false;
    let exitCode = null;
    let done = false;
    const collect = (chunk) => {
      output += chunk;
      if (output.length > 2 * KEEP_OUTPUT_CHARS) output = output.slice(-KEEP_OUTPUT_CHARS);
    };
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code: timedOut ? null : exitCode, timedOut, output });
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", (err) => {
      collect(`\n${err.message}`);
      exitCode = exitCode ?? 1;
      finish();
    });
    // A leftover background process can keep the pipes open after the command itself has exited:
    // give the output a second to drain, then move on.
    child.on("exit", (code) => {
      exitCode = code ?? 1;
      setTimeout(finish, 1_000).unref();
    });
    child.on("close", finish);
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, timeoutSeconds * 1_000);
  });
}

function killTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
  } else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
}

function git(args) {
  const r = spawnSync("git", args, { cwd: projectDir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : "";
}

/**
 * Changed, staged, deleted and untracked files, as forward-slash paths relative to the repo root.
 * A rename counts both its old and new path, so moving code into an ignored folder still counts.
 */
function changedFiles() {
  const entries = git(["status", "--porcelain", "-z", "--untracked-files=all"]).split("\0").filter(Boolean);
  const files = [];
  for (let i = 0; i < entries.length; i++) {
    const status = entries[i].slice(0, 2);
    files.push(entries[i].slice(3));
    if (status.includes("R") || status.includes("C")) files.push(entries[++i]); // the original path
  }
  return files;
}

/** Changes whenever any changed file's content does: path, size and modification time of each. */
function fingerprintOf(files) {
  const hash = createHash("sha1");
  for (const f of [...files].sort()) {
    try {
      const s = statSync(join(projectDir, f));
      hash.update(`${f}:${s.size}:${s.mtimeMs}\n`);
    } catch {
      hash.update(`${f}:deleted\n`);
    }
  }
  return hash.digest("hex");
}

/**
 * Small, explicit patterns instead of full globs:
 *   "docs/"  → anything under docs/        "*.md" → any file ending in .md
 *   "README.md" → that exact path          "apps/api/" → anything under apps/api/
 */
function matches(file, pattern) {
  if (pattern.startsWith("*.")) return file.endsWith(pattern.slice(1));
  if (pattern.endsWith("/")) return file.startsWith(pattern);
  return file === pattern;
}

/** One small state file per project and session, in the system temp folder; files older than 7 days are removed. */
function stateFile(sessionId) {
  const dir = join(tmpdir(), "claude-stop-checks");
  mkdirSync(dir, { recursive: true });
  const weekAgo = Date.now() - 7 * 24 * 3_600_000;
  for (const name of readdirSync(dir)) {
    try {
      if (statSync(join(dir, name)).mtimeMs < weekAgo) unlinkSync(join(dir, name));
    } catch {
      // another session may have removed it
    }
  }
  const key = createHash("sha1").update(`${projectDir}|${sessionId}`).digest("hex").slice(0, 16);
  return join(dir, `${key}.json`);
}

function readState(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

function writeState(path, value) {
  writeFileSync(path, JSON.stringify(value));
}

function tail(text, lines) {
  const all = text.trimEnd().split(/\r?\n/);
  return (all.length > lines ? ["…", ...all.slice(-lines)] : all).join("\n");
}

function respond(obj) {
  process.stdout.write(JSON.stringify(obj));
}
