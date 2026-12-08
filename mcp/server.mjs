// MCP server of the family budget for agents: Streamable HTTP on /mcp behind a
// bearer token, stateless (a fresh MCP server per request). Budget data comes
// from PocketBase through the agent's own family account (budget.mjs).
//
// Environment:
//   MCP_TOKEN          token the agent sends as "Authorization: Bearer …", 32+ characters
//   FAMILY_USERNAME    login of the agent's family account, FAMILY_PASSWORD its password
//   POCKETBASE_URL     default http://127.0.0.1:8090
//   FAMILY_TZ          time zone of "today", default Europe/Moscow
//   PORT, HOST         default 8080 on 127.0.0.1 (the cluster sets HOST=0.0.0.0)

import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { createBudget } from "./budget.mjs";
import { createBudgetServer } from "./tools.mjs";

const env = process.env;
const port = Number(env.PORT || 8080);
const host = env.HOST || "127.0.0.1";
const token = env.MCP_TOKEN || "";
const configured = token.length >= 32 && Boolean(env.FAMILY_USERNAME && env.FAMILY_PASSWORD);
// eslint-disable-next-line no-undef
const version = typeof __MCP_VERSION__ === "string" ? __MCP_VERSION__ : "dev";

const log = (...args) => console.log(new Date().toISOString(), ...args);
const logError = error => console.error(new Date().toISOString(), error?.stack || error);

const budget = createBudget({
  url: env.POCKETBASE_URL || "http://127.0.0.1:8090",
  username: String(env.FAMILY_USERNAME || "").trim().toLowerCase(),
  password: env.FAMILY_PASSWORD || "",
  timeZone: env.FAMILY_TZ || "Europe/Moscow"
});

const mcp = createMcpHandler(() => createBudgetServer(budget, { version, log: logError }), {
  legacy: "stateless",
  maxRequestBodySize: 64 * 1024,
  onerror: error => log("mcp:", error.message)
});
const handleMcp = toNodeHandler(mcp);

const digest = value => createHash("sha256").update(value).digest();
const expected = digest(token);

function authorized(req) {
  const [scheme, value] = String(req.headers.authorization || "").split(" ");
  return scheme?.toLowerCase() === "bearer" && Boolean(value) && timingSafeEqual(digest(value), expected);
}

function reply(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const path = new URL(req.url || "/", "http://localhost").pathname;
  if (path === "/healthz") return reply(res, 200, { ok: true, configured });
  if (path !== "/mcp") return reply(res, 404, { error: "Not found" });
  // The ingress also answers plain HTTP (for ACME); a token must not travel that way.
  if (req.headers["x-forwarded-proto"] === "http") return reply(res, 403, { error: "Use https" });
  if (!configured) return reply(res, 503, { error: "MCP server is not configured" });
  if (!authorized(req)) {
    log("refused: bad token from", req.headers["x-forwarded-for"] || req.socket.remoteAddress);
    return reply(res, 401, { error: "Unauthorized" }, { "WWW-Authenticate": 'Bearer realm="semeyny-byudzhet"' });
  }
  try {
    await handleMcp(req, res);
  } catch (error) {
    logError(error);
    if (!res.headersSent) reply(res, 500, { error: "Internal error" });
    else res.end();
  }
});

server.listen(port, host, () => {
  log(`semeyny-byudzhet MCP ${version} on ${host}:${port}/mcp${configured ? "" : " (not configured: set MCP_TOKEN, FAMILY_USERNAME, FAMILY_PASSWORD)"}`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    log(`${signal}, stopping`);
    server.close();
    mcp.close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
