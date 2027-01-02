/// <reference path="../pb_data/types.d.ts" />

// On nodbox the MCP server (mcp/) runs next to PocketBase in the same container and is
// published here, on the same domain (deploy/nodbox/start.sh sets FAMILY_MCP_URL). In the
// cluster the ingress routes /mcp itself. Answers are whole JSON or short event streams
// that end with the answer, so they are passed on at once.
if ($os.getenv("FAMILY_MCP_URL")) {
  ["POST", "GET", "DELETE"].forEach((method) => {
    routerAdd(method, "/mcp", (e) => {
      const headers = {};
      ["Authorization", "Content-Type", "Accept", "Mcp-Protocol-Version", "Mcp-Session-Id", "Mcp-Method", "Mcp-Name",
        "Last-Event-Id", "X-Forwarded-For", "X-Forwarded-Proto"].forEach((name) => {
        const value = e.request.header.get(name);
        if (value) headers[name] = value;
      });
      let response;
      try {
        response = $http.send({
          url: `${$os.getenv("FAMILY_MCP_URL")}/mcp`,
          method: e.request.method,
          headers: headers,
          body: e.request.method === "POST" ? readerToString(e.request.body, 64 * 1024 + 1) : "",
          timeout: 60,
        });
      } catch (err) {
        e.app.logger().error("MCP server does not answer", "error", String(err));
        return e.json(502, { error: "MCP server does not answer" });
      }
      const header = (name) => (response.headers[name] || [""])[0];
      ["Www-Authenticate", "Allow", "Mcp-Session-Id"].forEach((name) => {
        if (header(name)) e.response.header().set(name, header(name));
      });
      e.response.header().set("Cache-Control", "no-store");
      if (!response.body.length) return e.noContent(response.statusCode);
      return e.blob(response.statusCode, header("Content-Type") || "application/json", response.body);
    });
  });
}
