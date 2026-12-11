const SCRIPT_ID = 'tabspace-palette';

/** 浮层面板是可选功能：只有在设置里启用且用户授予了网页权限时，才动态注册内容脚本 */
export async function syncPaletteRegistration(enabled: boolean) {
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
    const granted = await chrome.permissions.contains({ origins: ['<all_urls>'] });
    if (enabled && granted) {
      if (!existing.length) {
        await chrome.scripting.registerContentScripts([
          { id: SCRIPT_ID, js: ['content-scripts/palette.js'], matches: ['<all_urls>'], runAt: 'document_idle' },
        ]);
      }
    } else if (existing.length) {
      await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
    }
  } catch (e) {
    console.warn('[tabspace] palette registration', e);
  }
}
