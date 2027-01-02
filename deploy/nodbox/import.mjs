// Receives the database of the family once, onto an empty disk (start.sh):
//
//   PUT /import   Authorization: Bearer $IMPORT_TOKEN   X-Sha256: <sum of the file>
//
// The file must arrive whole and be a healthy PocketBase database. It then takes its
// place on the disk and the server exits, so PocketBase can start. With a database on
// the disk this never runs, so nothing can be overwritten.
import { createHash, timingSafeEqual } from "node:crypto";
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";

const target = process.argv[2];
const token = process.env.IMPORT_TOKEN || "";
const limit = 64 * 1024 * 1024;
if (!target || token.length < 32) {
  console.error("import: a target path and an IMPORT_TOKEN of 32+ characters are needed");
  process.exit(1);
}

const sha256 = value => createHash("sha256").update(value).digest();
const authorized = req => timingSafeEqual(sha256(req.headers.authorization || ""), sha256(`Bearer ${token}`));

function check(path) {
  const db = new DatabaseSync(path);
  try {
    if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok") throw new Error("the database is damaged");
    return db.prepare("SELECT count(*) AS count FROM operations").get().count;
  } finally {
    db.close();
  }
}

async function receive(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("the file is too large");
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  if (sha256(body).toString("hex") !== req.headers["x-sha256"]) throw new Error("the checksum does not match");
  const temporary = `${target}.import`;
  try {
    writeFileSync(temporary, body, { mode: 0o600 });
    const operations = check(temporary);
    const file = openSync(temporary, "r");
    fsyncSync(file);
    closeSync(file);
    renameSync(temporary, target);
    return operations;
  } finally {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(temporary + suffix, { force: true });
  }
}

let busy = false;
const server = createServer(async (req, res) => {
  const reply = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", Connection: "close" });
    res.end(JSON.stringify(body));
  };
  // The platform sends traffic only after its health check.
  if (req.url === "/api/health") return reply(200, { code: 200, message: "Waiting for the database" });
  if (req.url !== "/import" || req.method !== "PUT") return reply(503, { error: "Waiting for the database" });
  if (!authorized(req)) return reply(401, { error: "Unauthorized" });
  if (busy) return reply(409, { error: "Another import is running" });
  busy = true;
  try {
    const operations = await receive(req);
    console.log(`import: the database is in place, ${operations} operations`);
    res.on("close", () => process.exit(0));
    reply(200, { operations });
  } catch (error) {
    busy = false;
    console.error("import:", error.message);
    reply(400, { error: error.message });
  }
});
server.listen(Number(process.env.PORT || 8090), "0.0.0.0", () => console.log("import: waiting for the database"));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(143));
