'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('secretApi', {
  onInit(callback) {
    ipcRenderer.on('secret:init', (_event, data) => { try { callback(data); } catch (err) { console.error(err); } });
  },
  submit(payload) { return ipcRenderer.invoke('secret:submit', payload); },
  cancel(id) { return ipcRenderer.invoke('secret:cancel', { id }); }
});
