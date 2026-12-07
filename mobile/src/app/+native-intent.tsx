export function redirectSystemPath({ path }: { path: string }) {
  // AuthSession receives the raw callback. Keep its credentials out of route params.
  if (path === 'reflo-sync-test://oidc' || path.startsWith('reflo-sync-test://oidc?')) return '/sync';
  return path;
}
