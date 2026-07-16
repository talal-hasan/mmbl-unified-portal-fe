#!/bin/sh
# Generates env.js from OS environment variables before nginx starts.
set -e

ENV_FILE="/usr/share/nginx/html/assets/env.js"

echo "Generating $ENV_FILE from environment variables..."

cat > "$ENV_FILE" <<ENVEOF
(function (window) {
  window.__env = {
    KEYCLOAK_URL:    '${KEYCLOAK_URL:-https://keycloak-up.octans.ai}',
    KEYCLOAK_REALM:  '${KEYCLOAK_REALM:-mmbl-realm}',
    KEYCLOAK_CLIENT: '${KEYCLOAK_CLIENT:-mmbl-angular}',
    API_URL:         '${API_URL:-https://k-client.octans.ai/mmbl/api/v1}',
    API_BASE_URL:    '${API_BASE_URL:-https://k-client.octans.ai/mmbl/api/v1}',
    MOCK_AUTH:       '${MOCK_AUTH:-false}',
  };
}(window));
ENVEOF

echo "env.js generated:"
cat "$ENV_FILE"
echo ""
echo "Starting nginx..."

exec nginx -g 'daemon off;'
