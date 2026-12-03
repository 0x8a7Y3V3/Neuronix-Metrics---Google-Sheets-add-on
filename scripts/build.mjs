#!/usr/bin/env node
// Builds the files you paste into Extensions > Apps Script.
//
//   npm run build            uses config/config.local.json (or $NEURONIX_CONFIG)
//   npm run build:example    uses the example config; for CI and quick checks
//
// The result in dist/ contains your API address, so dist/ is gitignored and the
// files must not be committed or shared publicly.

import { build } from "esbuild";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { customFunctionDocs, exportedFunctionNames, normalizeConfig } from "./lib/config.mjs";

const example = process.argv.includes("--example");
const configPath = example
  ? "config/config.example.json"
  : process.env.NEURONIX_CONFIG || "config/config.local.json";

if (!existsSync(configPath)) {
  console.error(
    `Missing ${configPath}.\nCopy config/config.example.json to config/config.local.json ` +
      "and fill in your values. That file is gitignored.",
  );
  process.exit(1);
}

let config;
try {
  config = normalizeConfig(JSON.parse(readFileSync(configPath, "utf8")));
} catch (err) {
  console.error(`Invalid ${configPath}: ${err.message}`);
  process.exit(1);
}

const entry = "src/gas/main.ts";
const entrySource = readFileSync(entry, "utf8");
const entryNames = exportedFunctionNames(entrySource);
const customFunctions = new Map(customFunctionDocs(entrySource).map((f) => [f.name, f]));
if (entryNames.length === 0) {
  console.error(`No exported functions found in ${entry}.`);
  process.exit(1);
}

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });

const result = await build({
  entryPoints: [entry],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "NeuronixAddon",
  target: "es2019",
  platform: "neutral",
  legalComments: "none",
  define: { __NEURONIX_CONFIG__: JSON.stringify(config) },
  logLevel: "warning",
});

// Apps Script only runs triggers and google.script.run calls for top-level
// function declarations, so each exported function gets a stub. Custom
// functions keep their JSDoc and parameter names for the formula help.
const stubs = entryNames
  .map((n) => {
    const cf = customFunctions.get(n);
    const call = `{ return NeuronixAddon.${n}.apply(null, arguments); }`;
    return cf ? `\n${cf.doc}\nfunction ${n}(${cf.params.join(", ")}) ${call}` : `function ${n}() ${call}`;
  })
  .join("\n");
const code = `/** @OnlyCurrentDoc */\n${result.outputFiles[0].text}\n${stubs}\n`;
writeFileSync("dist/Code.js", code);

copyFileSync("src/sidebar/Sidebar.html", "dist/Sidebar.html");

const manifest = readFileSync("appsscript.template.json", "utf8").replaceAll(
  "__API_ORIGIN__",
  config.apiOrigin,
);
JSON.parse(manifest); // fail loudly if the template ever breaks
writeFileSync("dist/appsscript.json", manifest);

console.log(`Built dist/Code.js, dist/Sidebar.html, dist/appsscript.json (${entryNames.length} entry points, ${customFunctions.size} cell formulas).`);
if (!example) {
  console.log("These files contain your API address. Do not commit or share them publicly.");
}
