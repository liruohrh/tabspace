import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  srcDir: 'src',
  // Chrome 137+ 正式版不再支持命令行加载扩展：dev 模式只构建 + 热更新，
  // 在 chrome://extensions 里「加载已解压的扩展程序」选择 .output/chrome-mv3-dev
  webExt: { disabled: true },
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ plugins: [tailwindcss()] }),
  hooks: {
    // 浮层内容脚本是运行时按需注册的，网页权限只作为可选权限在用户启用时申请；
    // WXT 会因 runtime 内容脚本自动加上 host_permissions，这里去掉。
    'build:manifestGenerated': (_wxt, manifest) => {
      delete manifest.host_permissions;
    },
  },
  manifest: {
    name: 'tabspace',
    default_locale: 'en',
    // 固定插件 id（gjboombobakhmigpniajjhepoeojbppp）：不管从哪个目录加载、是否拖入压缩包，id 都不变，
    // 数据（IndexedDB）和设置才不会因为换了加载方式而“丢失”。只放公钥；私钥不进仓库。不要删。
    key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA3zTvDZqvVKlOM94Aj1ZRGOEFovqc2C2vF+VPBxkaps95JwowIjJmX760cPlM7LSuE6cjo9vmoYZk7ro7FbaZzvYvzFNY+7kuFU5XX6pWVl+JY56q2g4j+WWmHBECoEyDgLigXh5w2PHRqa1yQuRMfmPJcnJzuynwigPANJPoRcmQsN5KfRmP2FoPUT2gxvGw1vEo5QNjEUhAGNiOZPbgd5aMRN3SleFMrcKBmtyLtup4fEIxu4PAh+KiK0w4bGRV2Gg1Sn8vRHeVMZdNE4I0os8yr8Qi63nvtwR35d2q0VpbwWmvmEtCygLlz9BZ4jYrjt0tIlKkneFXyR2BXwS6JwIDAQAB',
    description: '__MSG_extDescription__',
    permissions: ['tabs', 'sidePanel', 'storage', 'unlimitedStorage', 'alarms', 'tabGroups', 'scripting', 'favicon'],
    optional_host_permissions: ['<all_urls>'],
    action: { default_title: '__MSG_actionTitle__' },
    side_panel: { default_path: 'sidepanel.html' },
    omnibox: { keyword: 't' },
    commands: {
      'focus-search': {
        suggested_key: { default: 'Alt+T' },
        description: '__MSG_cmdFocusSearch__',
      },
      'keep-current': {
        suggested_key: { default: 'Alt+Shift+K' },
        description: '__MSG_cmdKeepCurrent__',
      },
      'toggle-palette': {
        description: '__MSG_cmdTogglePalette__',
      },
    },
  },
});
