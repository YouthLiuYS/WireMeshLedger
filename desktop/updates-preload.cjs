const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ledgerUpdates', {
  onOpen(callback) { ipcRenderer.on('ledger-update:open', () => callback()); },
  check() { return ipcRenderer.invoke('ledger-update:check'); },
  install() { return ipcRenderer.invoke('ledger-update:install'); },
  authorize(token) { return ipcRenderer.invoke('ledger-update:access', token); },
  openTokenPage() { return ipcRenderer.invoke('ledger-update:token-page'); },
});
