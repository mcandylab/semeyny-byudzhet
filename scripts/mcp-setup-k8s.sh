#!/bin/sh
# Gives an agent access to the budget through the MCP server (deploy/k8s/25-mcp.yaml).
# Creates the agent's own family account, a new token and the money-mcp Secret,
# restarts the MCP pod and prints the token once.
#
# Run it again to replace the token and the agent's password: the old token stops
# working. To cut access at once, remove the agent from the family in the app.
#
# Usage: npm run mcp:setup:k8s [-- login [Name]]   (default: agent "Агент"; KUBE_CONTEXT, default k0s-home)
set -eu

CONTEXT="${KUBE_CONTEXT:-k0s-home}"
PUBLIC_HOST="money.mcandylab.ru"
USERNAME="${1:-agent}"
NAME="${2:-Агент}"
kube() { kubectl --context "$CONTEXT" -n money "$@"; }
PB_FLAGS="--dir /pb/data --migrationsDir /app/pb_migrations --hooksDir /app/pb_hooks --automigrate=false"

kube get deployment mcp >/dev/null 2>&1 || { echo "Сначала выкатите MCP-сервер: npm run deploy:k8s" >&2; exit 1; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
chmod 700 "$TMP"
secret() { openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n'; }
secret > "$TMP/password"
secret > "$TMP/token"

# The account was made by an earlier run: only its password changes. It goes
# through stdin, so it never shows up in a process list.
reset_password() {
  { cat "$TMP/password"; echo; } | kube exec -i pocketbase-0 -c pocketbase -- sh -c \
    "IFS= read -r FAMILY_PASSWORD; export FAMILY_PASSWORD; exec /app/bin/pocketbase family:password \"\$0\" $PB_FLAGS" "$USERNAME"
}

# A new member joins by a one-hour invite code, like a person would.
join() {
  # shellcheck disable=SC2086
  code="$(kube exec pocketbase-0 -c pocketbase -- /app/bin/pocketbase family:invite 1 $PB_FLAGS | sed -n 's/.*Код приглашения: \([A-Z0-9-]*\).*/\1/p')"
  [ -n "$code" ] || { echo "Не удалось создать код приглашения" >&2; exit 1; }
  PASSWORD_FILE="$TMP/password" node -e '
    const [url, code, username, name] = process.argv.slice(1);
    const password = require("node:fs").readFileSync(process.env.PASSWORD_FILE, "utf8");
    fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, username, password, name }) })
      .then(async response => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.message || `HTTP ${response.status}`);
        console.log(`В семью добавлен участник ${body.record.username} («${body.record.name}»)`);
      })
      .catch(error => { console.error(`Не удалось добавить участника: ${error.message}`); process.exit(1); });
  ' "https://$PUBLIC_HOST/api/family/join" "$code" "$USERNAME" "$NAME"
}

# A login taken by a person is refused by join, so a family member is never touched.
current="$(kube get secret money-mcp -o jsonpath='{.data.FAMILY_USERNAME}' 2>/dev/null | base64 --decode 2>/dev/null || true)"
if [ "$current" != "$USERNAME" ] || ! reset_password; then
  join
fi

kube create secret generic money-mcp \
  --from-file=MCP_TOKEN="$TMP/token" \
  --from-file=FAMILY_PASSWORD="$TMP/password" \
  --from-literal=FAMILY_USERNAME="$USERNAME" \
  --dry-run=client -o yaml \
  | kube apply --server-side --force-conflicts --field-manager=mcp-setup -f - >/dev/null
kube rollout restart deployment/mcp >/dev/null
kube rollout status deployment/mcp --timeout=120s

TOKEN="$(cat "$TMP/token")"
cat <<EOF

MCP-сервер: https://$PUBLIC_HOST/mcp
Токен (больше не будет показан):

  $TOKEN

Hermes: строка в ~/.hermes/.env

  MONEY_MCP_TOKEN=$TOKEN

и сервер в ~/.hermes/config.yaml, потом проверка: hermes mcp test money

  mcp_servers:
    money:
      url: "https://$PUBLIC_HOST/mcp"
      headers:
        Authorization: "Bearer \${MONEY_MCP_TOKEN}"

Claude Code:

  claude mcp add --transport http --scope user money https://$PUBLIC_HOST/mcp --header "Authorization: Bearer $TOKEN"
EOF
