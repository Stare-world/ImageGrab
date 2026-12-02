/**
 * ImageGrab · service worker
 * 职责：接收 content 发来的图片列表 → 存入 storage → 打开画廊页。
 * 说明：MV3 的 service worker 没有 DOM，也不支持 URL.createObjectURL，
 *      所以 PNG 转换与下载都放在画廊页（普通页面）里做。
 */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'SCAN_RESULT') {
    chrome.storage.local.set(
      {
        ig_images: msg.images,
        ig_meta: {
          pageTitle: msg.pageTitle || '',
          pageUrl: msg.pageUrl || '',
          at: Date.now(),
        },
      },
      () => {
        chrome.tabs.create({ url: chrome.runtime.getURL('gallery.html') });
        sendResponse({ ok: true, count: msg.images.length });
      }
    );
    return true; // 异步响应
  }
  return false;
});
