// S1.4: the design sample screen is for checking the look on a phone. It is reachable only in
// development and preview builds; an unknown or missing app env counts as production.
export function showDesignSample(appEnv: string | undefined): boolean {
  return appEnv === 'development' || appEnv === 'preview';
}

export function designSampleEnabled(): boolean {
  return showDesignSample(process.env.EXPO_PUBLIC_APP_ENV);
}

// DIP-UX1 D-2: the link moved from Sign in to the bottom of Settings, still dev and preview only.
export interface SettingsLink {
  label: string;
  href: '/design';
}

export function settingsDeveloperLinks(appEnv: string | undefined): SettingsLink[] {
  return showDesignSample(appEnv) ? [{ label: 'Design sample', href: '/design' }] : [];
}
