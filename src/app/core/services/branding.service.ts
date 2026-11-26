import { Injectable, signal } from '@angular/core';
import { BRAND_PROFILES, DEFAULT_BRAND_PROFILE } from '../branding/brand-profiles';

export interface BrandPalette {
  primary: string;
  primaryDark: string;
  accent: string;
  analytics: string;
  analyticsDark: string;
  analyticsLight: string;
}

export interface BrandConfig {
  name: string;
  shortName: string;
  productName: string;
  logoUrl?: string;
  palette: BrandPalette;
}

/**
 * The single source of truth for tenant branding. Values can be supplied at
 * deploy time through env.js, so a demo can be re-skinned without rebuilding.
 */
@Injectable({ providedIn: 'root' })
export class BrandingService {
  readonly brand = signal<BrandConfig>(this.readRuntimeBrand());

  constructor() {
    this.apply(this.brand());
  }

  setBranding(brand: Partial<BrandConfig>): void {
    const next = {
      ...this.brand(),
      ...brand,
      palette: { ...this.brand().palette, ...brand.palette },
    };
    this.brand.set(next);
    this.apply(next);
  }

  private readRuntimeBrand(): BrandConfig {
    const runtime = window.__env;
    const profile = BRAND_PROFILES[runtime?.BRAND_PROFILE?.toLowerCase() ?? DEFAULT_BRAND_PROFILE]
      ?? BRAND_PROFILES[DEFAULT_BRAND_PROFILE];
    return {
      name: runtime?.BRAND_NAME || profile.name,
      shortName: runtime?.BRAND_SHORT_NAME || profile.shortName,
      productName: runtime?.BRAND_PRODUCT_NAME || profile.productName,
      logoUrl: runtime?.BRAND_LOGO_URL || profile.logoUrl,
      palette: {
        primary: runtime?.BRAND_PRIMARY || profile.palette.primary,
        primaryDark: runtime?.BRAND_PRIMARY_DARK || profile.palette.primaryDark,
        accent: runtime?.BRAND_ACCENT || profile.palette.accent,
        analytics: runtime?.BRAND_ANALYTICS || profile.palette.analytics,
        analyticsDark: runtime?.BRAND_ANALYTICS_DARK || profile.palette.analyticsDark,
        analyticsLight: runtime?.BRAND_ANALYTICS_LIGHT || profile.palette.analyticsLight,
      },
    };
  }

  private apply(brand: BrandConfig): void {
    const root = document.documentElement;
    root.style.setProperty('--brand-primary', brand.palette.primary);
    root.style.setProperty('--brand-primary-dark', brand.palette.primaryDark);
    root.style.setProperty('--brand-accent', brand.palette.accent);
    root.style.setProperty('--brand-analytics', brand.palette.analytics);
    root.style.setProperty('--brand-analytics-dark', brand.palette.analyticsDark);
    root.style.setProperty('--brand-analytics-light', brand.palette.analyticsLight);
    root.style.setProperty('--brand-gradient', `linear-gradient(120deg, ${brand.palette.primary} 0%, ${brand.palette.primaryDark} 100%)`);
    document.title = `${brand.name} | ${brand.productName}`;
  }
}
