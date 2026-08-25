const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('stickyNotes', {
  list: () => ipcRenderer.invoke('notes:list'),
  listTrash: () => ipcRenderer.invoke('notes:listTrash'),
  get: (id) => ipcRenderer.invoke('notes:get', id),
  create: (templateKey, anchorId) => ipcRenderer.invoke('notes:create', templateKey, anchorId),
  update: (id, patch) => ipcRenderer.invoke('notes:update', id, patch),
  remove: (id) => ipcRenderer.invoke('notes:delete', id),
  restore: (id) => ipcRenderer.invoke('notes:restore', id),
  purge: (id) => ipcRenderer.invoke('notes:purge', id),
  purgeAll: () => ipcRenderer.invoke('notes:purgeAll'),
  exportAll: () => ipcRenderer.invoke('notes:exportAll'),
  saveNoteAs: (id) => ipcRenderer.invoke('notes:saveNoteAs', id),
  emailNote: (id) => ipcRenderer.invoke('notes:emailNote', id),

  addPage: (id) => ipcRenderer.invoke('notes:addPage', id),
  removePage: (id, pageIndex) => ipcRenderer.invoke('notes:removePage', id, pageIndex),
  setActivePage: (id, index) => ipcRenderer.invoke('notes:setActivePage', id, index),
  updatePage: (id, pageIndex, patch) => ipcRenderer.invoke('notes:updatePage', id, pageIndex, patch),
  setTags: (id, tags) => ipcRenderer.invoke('notes:setTags', id, tags),
  applyTemplate: (id, templateKey) => ipcRenderer.invoke('notes:applyTemplate', id, templateKey),

  listTemplates: () => ipcRenderer.invoke('templates:list'),
  saveTemplate: (name, page) => ipcRenderer.invoke('templates:save', name, page),
  renameTemplate: (id, name) => ipcRenderer.invoke('templates:rename', id, name),
  removeTemplate: (id) => ipcRenderer.invoke('templates:remove', id),

  lock: (id, passphrase) => ipcRenderer.invoke('notes:lock', id, passphrase),
  unlock: (id, passphrase) => ipcRenderer.invoke('notes:unlock', id, passphrase),
  removeLock: (id, passphrase) => ipcRenderer.invoke('notes:removeLock', id, passphrase),

  addAttachment: (id) => ipcRenderer.invoke('notes:addAttachment', id),
  removeAttachment: (id, attachmentId) => ipcRenderer.invoke('notes:removeAttachment', id, attachmentId),
  openAttachment: (id, attachmentId) => ipcRenderer.invoke('notes:openAttachment', id, attachmentId),

  setBackgroundImage: (id) => ipcRenderer.invoke('notes:setBackgroundImage', id),
  removeBackgroundImage: (id) => ipcRenderer.invoke('notes:removeBackgroundImage', id),

  focusNote: (id) => ipcRenderer.invoke('window:focusNote', id),
  closeNote: (id) => ipcRenderer.invoke('window:closeNote', id),
  openSearch: () => ipcRenderer.invoke('window:openSearch'),
  openTrash: () => ipcRenderer.invoke('window:openTrash'),
  newNote: (templateKey, anchorId) => ipcRenderer.invoke('window:newNote', templateKey, anchorId),
  closeSelf: (noteId) => ipcRenderer.send('window:closeSelf', noteId),

  onChanged: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('notes:changed', listener);
    return () => ipcRenderer.removeListener('notes:changed', listener);
  },
});
