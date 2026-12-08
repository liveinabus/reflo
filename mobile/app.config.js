const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

// Use a separate Android app and SQLite database for the synthetic sync workspace.
module.exports = ({ config }) => {
  if (process.env.REFLO_LOCAL_SYNC_BUILD !== '1') return config;
  const localConfig = {
    ...config,
    name: 'Reflo Sync Test',
    scheme: 'reflo-sync-test',
    android: { ...config.android, package: 'nl.reflo.app.emulatortest' },
  };
  const withManifest = withAndroidManifest(localConfig, (config) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
    application.$['android:networkSecurityConfig'] = '@xml/reflo_local_network_security';
    return config;
  });
  return withDangerousMod(withManifest, ['android', async (config) => {
    const resources = join(config.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
    await mkdir(resources, { recursive: true });
    await writeFile(join(resources, 'reflo_local_network_security.xml'), `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">127.0.0.1</domain>
  </domain-config>
</network-security-config>
`);
    return config;
  }]);
};
