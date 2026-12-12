// S1.4: the design sample screen is for checking the look on a phone. It is reachable only in
// development and preview builds; an unknown or missing app env counts as production.
export function showDesignSample(appEnv: string | undefined): boolean {
  return appEnv === 'development' || appEnv === 'preview';
}

export function designSampleEnabled(): boolean {
  return showDesignSample(process.env.EXPO_PUBLIC_APP_ENV);
}
