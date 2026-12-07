/** The only bridge between the screens and the computer: one call function and one notice listener. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('absPos', {
  call: (method, args) => ipcRenderer.invoke('abs:call', method, args),
  onNotice: (listener) => {
    const wrapped = (_event, notice) => listener(notice);
    ipcRenderer.on('abs:notice', wrapped);
    return () => ipcRenderer.removeListener('abs:notice', wrapped);
  },
});
