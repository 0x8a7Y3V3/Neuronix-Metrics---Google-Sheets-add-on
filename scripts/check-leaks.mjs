#!/usr/bin/env node
// Fails when a file, a commit message or a commit identity contains something
// that must not reach a public repository.
//
//   node scripts/check-leaks.mjs                    scan the working tree
//   node scripts/check-leaks.mjs --staged           scan what is staged
//   node scripts/check-leaks.mjs --message-file f   scan one commit message
//   node scripts/check-leaks.mjs --range a..b       also scan commits in a range
//
// Only generic rules live in the repository. Project-specific strings come from
// the gitignored local config (config/config.local.json or $NEURONIX_CONFIG).

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import {
  checkAuthorEmail,
  formatFinding,
  localRules,
  scanText,
  shouldSkipFile,
} from "./lib/leaks.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

function git(...gitArgs) {
  return execFileSync("git", gitArgs, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function loadLocalConfig() {
  const path = process.env.NEURONIX_CONFIG || "config/config.local.json";
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    console.error(`Could not read ${path}; the local forbidden-strings check is skipped.`);
    return null;
  }
}

const extraRules = localRules(loadLocalConfig());
const findings = [];

const messageFile = value("--message-file");
if (messageFile) {
  findings.push(...scanText(readFileSync(messageFile, "utf8"), "commit message", extraRules));
} else if (flag("--staged")) {
  const names = git("diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR")
    .split("\0")
    .filter(Boolean);
  for (const name of names) {
    if (shouldSkipFile(name)) continue;
    findings.push(...scanText(git("show", `:${name}`), name, extraRules));
  }
} else {
  const names = git("ls-files", "-z", "--cached", "--others", "--exclude-standard")
    .split("\0")
    .filter(Boolean);
  for (const name of names) {
    if (shouldSkipFile(name) || !existsSync(name)) continue;
    findings.push(...scanText(readFileSync(name, "utf8"), name, extraRules));
  }
}

const range = value("--range");
if (range) {
  const log = git("log", "--format=%H%x1f%ae%x1f%ce%x1f%B%x1e", range).split("\x1e");
  for (const entry of log) {
    if (!entry.trim()) continue;
    const [hash, authorEmail, committerEmail, body] = entry.trim().split("\x1f");
    const short = (hash ?? "").slice(0, 7);
    findings.push(...checkAuthorEmail(authorEmail ?? "", `commit ${short} author`));
    findings.push(...checkAuthorEmail(committerEmail ?? "", `commit ${short} committer`));
    findings.push(...scanText(body ?? "", `commit ${short} message`, extraRules));
  }
}

if (findings.length > 0) {
  console.error("Leak check failed. Remove or replace the flagged content:\n");
  for (const f of findings) console.error("  " + formatFinding(f));
  console.error(
    `\n${findings.length} finding(s). Matched text is not printed on purpose. ` +
      "Project-specific values belong in config/config.local.json, which is gitignored.",
  );
  process.exit(1);
}
console.log("Leak check passed.");
