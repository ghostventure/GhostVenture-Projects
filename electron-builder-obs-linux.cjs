const app = require('./package.json')

module.exports = {
  ...app.build,
  appId: 'com.blacklion.overhead.obs',
  productName: 'OverHead OBS',
  extraMetadata: { name: 'overhead-obs', main: 'electron-obs-main.cjs', desktopName: 'com.blacklion.overhead.obs' },
  linux: {
    ...app.build.linux,
    artifactName: 'OBS-${version}-${arch}.${ext}',
    desktop: {
      ...app.build.linux.desktop,
      entry: { ...app.build.linux.desktop.entry, Name: 'OverHead OBS', Comment: 'Workspace subscriptions, tiers, licenses, and billing' },
    },
  },
}
