// Bundles the MCP server with its dependencies and the budget math of the app
// (app/utils) into one file, dist/server.mjs: the cluster runs it on a plain
// Node image from a ConfigMap (scripts/deploy-k8s.sh).

import { readFileSync } from "node:fs";
import { build } from "esbuild";

const { version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8"));

const result = await build({
  entryPoints: [new URL("server.mjs", import.meta.url).pathname],
  outfile: new URL("dist/server.mjs", import.meta.url).pathname,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  minify: true,
  legalComments: "none",
  metafile: true,
  define: { __MCP_VERSION__: JSON.stringify(version) },
  // Some CommonJS dependencies call require(); ESM output needs it defined.
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  logLevel: "warning"
});

const bytes = Object.values(result.metafile.outputs).reduce((total, output) => total + output.bytes, 0);
console.log(`dist/server.mjs: ${Math.round(bytes / 1024)} KB`);
