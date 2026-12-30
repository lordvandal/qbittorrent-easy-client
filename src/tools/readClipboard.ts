/** Set on the settings page; without it the browser would ask at every use */
export const CLIPBOARD_PERMISSION: chrome.permissions.Permissions = {
  permissions: ['clipboardRead'],
};

/** The text in the clipboard, or nothing where reading it is not allowed */
export default function readClipboard(): Promise<string> {
  return new Promise((resolve) => {
    chrome.permissions.contains(CLIPBOARD_PERMISSION, (allowed) => {
      if (chrome.runtime.lastError || !allowed) {
        resolve('');
        return;
      }
      navigator.clipboard.readText().then(resolve, () => resolve(''));
    });
  });
}
