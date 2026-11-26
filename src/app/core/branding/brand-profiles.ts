import type { BrandConfig } from '../services/branding.service';

/**
 * Built-in demo brand profiles. Runtime BRAND_* variables always override these
 * values, allowing a tenant-specific logo and palette without a new build.
 */
export const BRAND_PROFILES: Record<string, BrandConfig> = {
  mcb: {
    name: 'MCB Bank',
    shortName: 'MCB',
    productName: 'Case Management',
    logoUrl: 'assets/branding/mcb-logo.svg',
    palette: { primary: '#36AE27', primaryDark: '#218A1D', accent: '#0755A5', analytics: '#0755A5', analyticsDark: '#003A70', analyticsLight: '#8BBFE8' },
  },
  mmbl: {
    name: 'MMBL',
    shortName: 'MMBL',
    productName: 'Case Management',
    logoUrl: 'assets/branding/mmbl-logo.svg',
    palette: { primary: '#E11D48', primaryDark: '#9F1239', accent: '#7C3AED', analytics: '#DC2626', analyticsDark: '#991B1B', analyticsLight: '#F87171' },
  },
};

export const DEFAULT_BRAND_PROFILE = 'mcb';
