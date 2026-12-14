const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ledgerUpdates', {
  onOpen(callback) { ipcRenderer.on('ledger-update:open', () => callback()); },
  check() { return ipcRenderer.invoke('ledger-update:check'); },
  install() { return ipcRenderer.invoke('ledger-update:install'); },
});
