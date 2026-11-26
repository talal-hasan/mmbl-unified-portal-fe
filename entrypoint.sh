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
    DEMO_BYPASS_AUTH: '${DEMO_BYPASS_AUTH:-false}',
    BRAND_PROFILE:   '${BRAND_PROFILE:-mcb}',
    BRAND_NAME:      '${BRAND_NAME:-MCB Bank}',
    BRAND_SHORT_NAME:'${BRAND_SHORT_NAME:-MCB}',
    BRAND_PRODUCT_NAME: '${BRAND_PRODUCT_NAME:-Case Management}',
    BRAND_LOGO_URL:  '${BRAND_LOGO_URL:-}',
    BRAND_PRIMARY:   '${BRAND_PRIMARY:-}',
    BRAND_PRIMARY_DARK: '${BRAND_PRIMARY_DARK:-}',
    BRAND_ACCENT:    '${BRAND_ACCENT:-}',
    BRAND_ANALYTICS: '${BRAND_ANALYTICS:-}',
    BRAND_ANALYTICS_DARK: '${BRAND_ANALYTICS_DARK:-}',
    BRAND_ANALYTICS_LIGHT: '${BRAND_ANALYTICS_LIGHT:-}',
  };
}(window));
ENVEOF

echo "env.js generated:"
cat "$ENV_FILE"
echo ""
echo "Starting nginx..."

exec nginx -g 'daemon off;'
