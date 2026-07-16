import { KeycloakConfig, KeycloakInitOptions } from 'keycloak-js';
import { environment } from '../../../environments/environment';

export const keycloakConfig: KeycloakConfig = {
  url:      environment.keycloak.url,
  realm:    environment.keycloak.realm,
  clientId: environment.keycloak.clientId,
};

export const keycloakInitOptions: KeycloakInitOptions = {
  flow:             'standard',
  pkceMethod:       'S256',
  onLoad:           'login-required',  // redirects to KC login if not authenticated; no iframe probe
  checkLoginIframe: false,
};