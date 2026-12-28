const api = globalThis.browser ?? globalThis.chrome;

const CONTEXT_MENU_ID = 'comfypdf-open-pdf';

api.action.onClicked.addListener(() => {
  void api.tabs.create({ url: api.runtime.getURL('index.html') });
});

api.runtime.onInstalled.addListener(() => {
  api.contextMenus.removeAll(() => {
    api.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: 'Open in ComfyPDF',
      contexts: ['link'],
      targetUrlPatterns: ['*://*/*.pdf', '*://*/*.pdf?*'],
    });
    api.contextMenus.create({
      id: `${CONTEXT_MENU_ID}-page`,
      title: 'Open PDF in ComfyPDF',
      contexts: ['page'],
      documentUrlPatterns: ['*://*/*.pdf', '*://*/*.pdf?*'],
    });
  });
});

api.contextMenus.onClicked.addListener((info) => {
  const targetUrl = info.linkUrl || info.pageUrl;
  if (!targetUrl) return;
  const url = `${api.runtime.getURL('index.html')}?src=${encodeURIComponent(targetUrl)}`;
  void api.tabs.create({ url });
});
