// Use a separate Android app and SQLite database for the synthetic sync workspace.
module.exports = ({ config }) => {
  if (process.env.REFLO_LOCAL_SYNC_BUILD !== '1') return config;
  return {
    ...config,
    name: 'Reflo Sync Test',
    android: { ...config.android, package: 'nl.reflo.app.emulatortest' },
  };
};
