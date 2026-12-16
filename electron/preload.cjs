'use strict';

/*
 * The only bridge between the page and the computer. The page gets `window.lamca` with a
 * few file operations, and nothing else (no Node.js, no general file access).
 * The shape matches LamcaDesktopApi in src/lib/desktop.ts.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lamca', {
  isDesktop: true,
  loadWorkspace: () => ipcRenderer.sendSync('workspace:load'),
  quarantineWorkspace: () => ipcRenderer.sendSync('workspace:quarantine'),
  saveWorkspace: (json) => ipcRenderer.invoke('workspace:save', json),
  saveWorkspaceSync: (json) => {
    const result = ipcRenderer.sendSync('workspace:save-sync', json);
    if (!result || !result.ok) throw new Error(result?.error || 'Could not save the workspace.');
  },
  loadSettings: () => ipcRenderer.sendSync('settings:load'),
  saveSettingsSync: (json) => {
    const result = ipcRenderer.sendSync('settings:save', json);
    if (!result || !result.ok) throw new Error(result?.error || 'Could not save settings.');
  },
  listPdfs: (tabId) => ipcRenderer.invoke('pdf:list', tabId),
  savePdf: (record, data) => ipcRenderer.invoke('pdf:save', record, data),
  updatePdfMeta: (record) => ipcRenderer.invoke('pdf:update-meta', record),
  readPdf: (id) => ipcRenderer.invoke('pdf:read', id),
  readPdfText: (id) => ipcRenderer.invoke('pdf:text', id),
  deletePdf: (id) => ipcRenderer.invoke('pdf:delete', id),
  trashPdf: (id) => ipcRenderer.invoke('pdf:trash', id),
  restorePdf: (id) => ipcRenderer.invoke('pdf:restore', id),
  setAsidePdfs: (ids) => ipcRenderer.invoke('pdf:set-aside', ids),
  showDataFolder: () => ipcRenderer.invoke('data:show-folder'),
  onMenuCommand: (callback) => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('menu:command', listener);
    return () => ipcRenderer.removeListener('menu:command', listener);
  },
});
