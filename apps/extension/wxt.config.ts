import { resolve } from 'node:path';
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'ZetaLog',
    description: 'Track your Zetamac scores and compare them on a worldwide leaderboard.',
    // `launchWebAuthFlow` keeps an MV3 worker alive reliably from Chrome 116.
    minimum_chrome_version: '116',
    // Keep pending games offline until the next alarm can retry the upload.
    permissions: ['storage', 'alarms', 'unlimitedStorage', 'identity'],
    icons: {
      16: '/icon-16.png',
      32: '/icon-32.png',
      48: '/icon-48.png',
      96: '/icon-96.png',
      128: '/icon-128.png',
    },
  },
  hooks: {
    'build:publicAssets': (wxt, files) => {
      files.push({
        absoluteSrc: resolve(wxt.config.root, '../web/public/fonts.txt'),
        relativeDest: 'fonts.txt',
      });
    },
    // Only local builds may link an account through localhost.
    'build:manifestGenerated': (wxt, manifest) => {
      if (wxt.config.mode === 'development') return;
      for (const script of manifest.content_scripts ?? []) {
        script.matches = (script.matches ?? []).filter((match) => !match.includes('//localhost'));
      }
    },
  },
});
