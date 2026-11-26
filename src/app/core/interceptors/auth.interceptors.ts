/**
 * src/app/core/interceptors/auth.interceptor.ts
 *
 * keycloak-angular v20: inject Keycloak directly from 'keycloak-js'
 * instead of KeycloakService.
 */

import { inject } from '@angular/core';
import { HttpInterceptorFn, HttpRequest, HttpHandlerFn } from '@angular/common/http';
import { from, switchMap, catchError, throwError } from 'rxjs';
import Keycloak from 'keycloak-js';
import { environment } from '../../../environments/environment';

export const authInterceptor: HttpInterceptorFn = (
  req: HttpRequest<unknown>,
  next: HttpHandlerFn
) => {
  const isApiCall =
    req.url.startsWith(environment.apiUrl) ||
    req.url.startsWith(environment.apiBaseUrl) ||
    req.url.startsWith('/mmbl/api');

  if (!isApiCall) {
    return next(req);
  }

  // ── MOCK MODE ──────────────────────────────────────────────────────────────
  if (environment.mockAuth || environment.demoBypassAuth) {
    return next(
      req.clone({ setHeaders: { Authorization: 'Bearer mock-token' } })
    );
  }

  // ── LIVE MODE ──────────────────────────────────────────────────────────────
  const keycloak = inject(Keycloak);

  if (!keycloak.authenticated) {
    return next(req);
  }

  // If token is still valid (not expiring within 5 seconds), use it directly
  // without making any call back to Keycloak. Only call updateToken when the
  // token is genuinely about to expire.
  const tokenExpiresIn = (keycloak.tokenParsed?.exp ?? 0) - Math.ceil(Date.now() / 1000);

  if (tokenExpiresIn > 5) {
    // Token is valid — attach it directly, no server round-trip needed
    return next(
      req.clone({ setHeaders: { Authorization: `Bearer ${keycloak.token}` } })
    );
  }

  // Token is expiring soon — refresh it first, then proceed
  return from(keycloak.updateToken(5)).pipe(
    switchMap(() =>
      next(req.clone({ setHeaders: { Authorization: `Bearer ${keycloak.token}` } }))
    ),
    catchError(err => {
      keycloak.login();
      return throwError(() => err);
    })
  );
};
