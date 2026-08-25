const {
  app,
  BrowserWindow,
  ipcMain,
  Tray,
  Menu,
  globalShortcut,
  Notification,
  nativeImage,
  dialog,
  screen,
  shell,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const isDev = !app.isPackaged;
const DEV_SERVER_URL = 'http://localhost:5174';
const storePath = () => path.join(app.getPath('userData'), 'notes.json');
const templatesPath = () => path.join(app.getPath('userData'), 'templates.json');
const attachmentsDir = (noteId) => path.join(app.getPath('userData'), 'attachments', noteId);
const backgroundsDir = (noteId) => path.join(app.getPath('userData'), 'backgrounds', noteId);
const IMAGE_MIME_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

// Windows silently drops/mislabels notifications from apps without a registered AppUserModelID,
// especially when running unpackaged (`electron .` in dev) — set this unconditionally so
// reminder notifications actually show up, both in dev and once packaged.
if (process.platform === 'win32') {
  app.setAppUserModelId('com.jeffpunchesup.punchoutstickynotes');
}

const COLORS = {
  yellow: '#fff6a8',
  pink: '#ffd1e6',
  blue: '#cdeaff',
  green: '#d4f7d0',
  purple: '#e6d9ff',
  dark: '#2b2b2f',
};
const colorHex = (color) => COLORS[color] || COLORS.yellow;

const TEMPLATES = {
  blank: () => ({ mode: 'text', text: '', items: [] }),
  checklist: () => ({ mode: 'checklist', text: '', items: [] }),
  todo: () => ({ mode: 'checklist', text: '', items: [{ id: crypto.randomUUID(), text: '', done: false }] }),
  meeting: () => ({
    mode: 'text',
    text: '<b>Attendees:</b><br><br><b>Agenda:</b><br><br><b>Action Items:</b><br>',
    items: [],
  }),
  whileYouWereOut: () => ({
    mode: 'text',
    text:
      '<b>WHILE YOU WERE OUT</b><br><br>' +
      '<b>Date/Time:</b> <br>' +
      '<b>Caller:</b> <br>' +
      '<b>Company:</b> <br>' +
      '<b>Phone:</b> <br><br>' +
      '☐ Telephoned&nbsp;&nbsp;&nbsp;☐ Please call back<br>' +
      '☐ Returned your call&nbsp;&nbsp;&nbsp;☐ Will call again<br>' +
      '☐ Came to see you&nbsp;&nbsp;&nbsp;☐ Wants to see you<br>' +
      '☐ URGENT<br><br>' +
      '<b>Message:</b><br>',
    items: [],
  }),
  missedCall: () => ({
    mode: 'text',
    text:
      '<b>MISSED CALL</b><br><br>' +
      '<b>From:</b> <br>' +
      '<b>Number:</b> <br>' +
      '<b>Time:</b> <br>' +
      '<b>Call back?</b> Yes&nbsp;/&nbsp;No<br><br>' +
      '<b>Notes:</b><br>',
    items: [],
  }),
};

// User-saved custom templates (name + page content), separate from the built-in TEMPLATES
// above — kept in their own small file rather than folded into notes.json since they aren't
// notes themselves.
let customTemplates = [];
let templatesSaveTimer = null;

function loadTemplates() {
  try {
    customTemplates = JSON.parse(fs.readFileSync(templatesPath(), 'utf-8'));
  } catch {
    customTemplates = [];
  }
}

function persistTemplates() {
  clearTimeout(templatesSaveTimer);
  templatesSaveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(templatesPath()), { recursive: true });
      fs.writeFileSync(templatesPath(), JSON.stringify(customTemplates, null, 2), 'utf-8');
    } catch (err) {
      console.error('Failed to save templates.json:', err);
    }
  }, 250);
}

// Resolves either a built-in template key or a custom one (prefixed "custom:<id>") to page
// content ({mode, text, items}) — the one place notes:applyTemplate needs to branch on source.
function pageFromTemplateKey(key) {
  if (typeof key === 'string' && key.startsWith('custom:')) {
    const custom = customTemplates.find((t) => t.id === key.slice('custom:'.length));
    if (custom) return { mode: custom.mode, text: custom.text, items: custom.items };
  }
  return (TEMPLATES[key] || TEMPLATES.blank)();
}

/** @type {Array<object>} in-memory notes; the array + note objects are the source of truth */
let notes = [];
const noteWindows = new Map(); // noteId -> BrowserWindow
const reminderTimers = new Map(); // noteId -> Timeout
const noteKeys = new Map(); // noteId -> Buffer(32) — derived encryption key, session-only (never persisted)
let searchWindow = null;
let trashWindow = null;
let tray = null;
let saveTimer = null;

function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function previewForNote(n) {
  const page = n.pages && n.pages[0];
  if (!page) return '';
  if (page.mode === 'checklist') return (page.items || []).map((it) => it.text).join(', ');
  return stripHtml(page.text);
}

// ---- crypto (note locking) ----
function deriveKey(passphrase, saltHex) {
  return crypto.scryptSync(passphrase, Buffer.from(saltHex, 'hex'), 32);
}
function encryptPages(pages, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(pages), 'utf-8')), cipher.final()]);
  return { iv: iv.toString('hex'), authTag: cipher.getAuthTag().toString('hex'), cipherText: encrypted.toString('hex') };
}
function decryptPages(lock, key) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(lock.iv, 'hex'));
  decipher.setAuthTag(Buffer.from(lock.authTag, 'hex'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(lock.cipherText, 'hex')), decipher.final()]);
  return JSON.parse(decrypted.toString('utf-8'));
}

// Read on demand rather than cached on the note object — background images are small (a
// logo), and this keeps notes.json holding only the file reference, never image bytes.
function backgroundImageDataUrl(n) {
  if (!n.backgroundImage) return null;
  try {
    const filePath = path.join(backgroundsDir(n.id), n.backgroundImage.storedName);
    const buf = fs.readFileSync(filePath);
    const mime = IMAGE_MIME_TYPES[path.extname(n.backgroundImage.storedName).toLowerCase()] || 'application/octet-stream';
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

// Strips the encrypted blob (`lock`) before anything leaves main — renderer never sees key
// material. `needsUnlock` tells the renderer whether it must show a passphrase prompt instead
// of the editor: true for a locked note this session hasn't successfully unlocked yet.
function serializeNote(n) {
  const needsUnlock = !!n.locked && !noteKeys.has(n.id);
  const { lock, ...rest } = n;
  return { ...rest, pages: needsUnlock ? [] : n.pages, needsUnlock, backgroundImageUrl: backgroundImageDataUrl(n) };
}

function migrateNote(raw) {
  const note = { ...raw };
  if (!Array.isArray(note.pages)) {
    note.pages = [
      { id: crypto.randomUUID(), mode: note.mode || 'text', text: note.text || '', items: note.items || [] },
    ];
    delete note.mode;
    delete note.text;
    delete note.items;
  }
  if (typeof note.activePage !== 'number' || note.activePage < 0 || note.activePage >= note.pages.length) {
    note.activePage = 0;
  }
  if (typeof note.reminder === 'number') {
    note.reminder = { time: note.reminder, repeat: 'none' };
  }
  delete note.reminderFired; // superseded by one-time reminders being cleared on fire
  if (!note.tags) note.tags = [];
  if (!note.attachments) note.attachments = [];
  if (note.locked === undefined) note.locked = false;
  if (note.lock === undefined) note.lock = null;
  if (note.backgroundImage === undefined) note.backgroundImage = null;
  if (note.backgroundOpacity == null) note.backgroundOpacity = 0.12;
  if (note.open === undefined) note.open = true; // pre-existing notes keep today's reopen-everything behavior
  if (note.closedAt === undefined) note.closedAt = null;
  return note;
}

function loadNotes() {
  try {
    notes = JSON.parse(fs.readFileSync(storePath(), 'utf-8')).map(migrateNote);
    return;
  } catch (err) {
    console.error('notes.json unreadable, trying backup:', err);
  }
  // notes.json.bak is the last write before the most recent one — if the primary file got
  // corrupted (e.g. power loss mid-write, before the atomic rename below could complete),
  // recover from it rather than silently starting over with zero notes.
  try {
    notes = JSON.parse(fs.readFileSync(`${storePath()}.bak`, 'utf-8')).map(migrateNote);
    console.log('[notes] recovered from notes.json.bak');
  } catch {
    notes = [];
  }
}

function writeNotesToDisk() {
  try {
    fs.mkdirSync(path.dirname(storePath()), { recursive: true });
    const diskNotes = notes.map((n) => {
      if (!n.locked) return n;
      const key = noteKeys.get(n.id);
      if (key) {
        n.lock = { salt: n.lock.salt, ...encryptPages(n.pages, key) };
      }
      const { pages, ...rest } = n;
      return { ...rest, pages: [] }; // never write plaintext for a locked note
    });
    const json = JSON.stringify(diskNotes, null, 2);
    // Write-to-temp-then-rename is atomic on Windows/NTFS: a crash or power loss mid-write
    // corrupts only the .tmp file, never the notes.json readers actually load from. The .bak
    // copy (previous good state) is kept as a second fallback — see loadNotes().
    const tmpPath = `${storePath()}.tmp`;
    fs.writeFileSync(tmpPath, json, 'utf-8');
    if (fs.existsSync(storePath())) {
      try {
        fs.copyFileSync(storePath(), `${storePath()}.bak`);
      } catch (err) {
        console.error('Failed to update notes.json.bak:', err);
      }
    }
    fs.renameSync(tmpPath, storePath());
  } catch (err) {
    console.error('Failed to save notes.json:', err);
  }
}

function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeNotesToDisk, 250);
}

function flushPersist() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    writeNotesToDisk();
  }
}

function getNote(id) {
  return notes.find((n) => n.id === id);
}

function notifyChanged() {
  if (tray) tray.setContextMenu(buildTrayMenu());
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('notes:changed');
  }
}

function loadRole(win, role, params) {
  const qs = new URLSearchParams({ role, ...(params || {}) }).toString();
  if (isDev) {
    win.loadURL(`${DEV_SERVER_URL}/?${qs}`);
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'), { search: `?${qs}` });
  }
}

function interceptNavigation(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });
}

// Tracks whichever note window was focused most recently, so a new note triggered from the
// tray/hotkey (no specific "from this note" context) still lands near whatever you were just
// looking at, not a fixed screen corner.
let lastFocusedNoteId = null;

// Anchors the new position on a specific note (whichever one the "+" was clicked from, or the
// last-focused note as a fallback) using that note's actual current position — not an
// in-memory counter, which would reset (and default back to the top-left corner) every time
// the app restarts even though the user's existing notes are still scattered around the screen.
function nextCascadePosition(anchorNote) {
  const { workArea } = screen.getPrimaryDisplay();
  const step = 32;
  const startPos = { x: workArea.x + 48, y: workArea.y + 48 };
  const base = anchorNote && anchorNote.x != null ? { x: anchorNote.x, y: anchorNote.y } : startPos;
  let pos = { x: base.x + step, y: base.y + step };
  // Wrap back to the start corner once the cascade would run off the visible work area.
  if (pos.x + 260 > workArea.x + workArea.width || pos.y + 260 > workArea.y + workArea.height) {
    pos = startPos;
  }
  return pos;
}

function createNoteWindow(note) {
  const existing = noteWindows.get(note.id);
  if (existing && !existing.isDestroyed()) {
    existing.show();
    existing.focus();
    return existing;
  }
  if (note.x == null || note.y == null) {
    const pos = nextCascadePosition(getNote(lastFocusedNoteId));
    note.x = pos.x;
    note.y = pos.y;
    persist();
  }
  const win = new BrowserWindow({
    width: note.width || 260,
    height: note.height || 260,
    x: note.x,
    y: note.y,
    minWidth: 180,
    minHeight: 160,
    frame: false,
    resizable: true,
    skipTaskbar: true,
    alwaysOnTop: !!note.alwaysOnTop,
    backgroundColor: colorHex(note.color),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  loadRole(win, 'note', { id: note.id });
  interceptNavigation(win);
  win.once('ready-to-show', () => win.show());

  const persistBounds = () => {
    const b = win.getBounds();
    const n = getNote(note.id);
    if (!n) return;
    n.x = b.x;
    n.y = b.y;
    n.width = b.width;
    n.height = b.height;
    n.updatedAt = Date.now();
    persist();
  };
  win.on('moved', persistBounds);
  win.on('resized', persistBounds);
  win.on('focus', () => {
    lastFocusedNoteId = note.id;
  });
  win.on('closed', () => noteWindows.delete(note.id));

  noteWindows.set(note.id, win);
  return win;
}

function closeNoteWindow(id) {
  const win = noteWindows.get(id);
  if (win && !win.isDestroyed()) win.close();
}

function nextOccurrence(time, repeat) {
  const d = new Date(time);
  if (repeat === 'daily') d.setDate(d.getDate() + 1);
  else if (repeat === 'weekly') d.setDate(d.getDate() + 7);
  else if (repeat === 'monthly') d.setMonth(d.getMonth() + 1);
  return d.getTime();
}

function armReminder(note) {
  if (!note) return;
  const existing = reminderTimers.get(note.id);
  if (existing) {
    clearTimeout(existing);
    reminderTimers.delete(note.id);
  }
  if (!note.reminder || note.deletedAt) return;
  const MAX_TIMEOUT = 2147483647; // setTimeout's max delay (~24.8 days)
  const target = note.reminder.snoozedUntil || note.reminder.time;
  const delay = target - Date.now();
  console.log(`[reminders] armed note ${note.id} for ${new Date(target).toLocaleString()} (in ${Math.round(delay / 1000)}s)`);
  if (delay <= 0) {
    fireReminder(note.id);
    return;
  }
  reminderTimers.set(
    note.id,
    setTimeout(() => fireReminder(note.id), Math.min(delay, MAX_TIMEOUT)),
  );
}

function fireReminder(id) {
  const n = getNote(id);
  if (!n || n.deletedAt || !n.reminder) return;
  const preview = n.locked ? '🔒 Locked note reminder' : previewForNote(n).slice(0, 140) || 'Sticky note reminder';
  console.log(`[reminders] firing for note ${id}: "${preview}" (Notification.isSupported: ${Notification.isSupported()})`);
  const notif = new Notification({
    title: 'Punchout Sticky Notes reminder',
    body: preview,
    actions: [{ type: 'button', text: 'Snooze 10 min' }],
  });
  notif.on('click', () => focusNote(id));
  notif.on('action', (_e, index) => {
    if (index === 0 && n.reminder) {
      n.reminder.snoozedUntil = Date.now() + 10 * 60 * 1000;
      persist();
      armReminder(n);
      notifyChanged();
    }
  });
  notif.on('show', () => console.log(`[reminders] notification shown for note ${id}`));
  notif.on('failed', (_e, error) => console.error(`[reminders] notification failed for note ${id}:`, error));
  notif.show();

  if (n.reminder.repeat && n.reminder.repeat !== 'none') {
    n.reminder = { time: nextOccurrence(n.reminder.time, n.reminder.repeat), repeat: n.reminder.repeat };
  } else {
    n.reminder = null;
  }
  persist();
  armReminder(n);
  notifyChanged();
}

function focusNote(id) {
  const n = getNote(id);
  if (!n || n.deletedAt) return;
  if (!n.open) {
    n.open = true;
    n.closedAt = null;
    persist();
  }
  createNoteWindow(n).focus();
}

function createNewNote(templateKey, anchorId) {
  const id = crypto.randomUUID();
  const now = Date.now();
  const page = (TEMPLATES[templateKey] || TEMPLATES.blank)();
  const pos = nextCascadePosition(getNote(anchorId) || getNote(lastFocusedNoteId));
  const note = {
    id,
    color: 'yellow',
    tags: [],
    pages: [{ id: crypto.randomUUID(), ...page }],
    activePage: 0,
    locked: false,
    lock: null,
    attachments: [],
    backgroundImage: null,
    backgroundOpacity: 0.12,
    x: pos.x,
    y: pos.y,
    width: 260,
    height: 260,
    alwaysOnTop: false,
    reminder: null,
    open: true,
    closedAt: null,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  notes.push(note);
  persist();
  createNoteWindow(note);
  notifyChanged();
  return serializeNote(note);
}

// Startup only: reopens whatever was left open last session — a note explicitly closed (✕)
// or hidden via "Hide All Notes" stays closed across a restart, it doesn't come back on its
// own. Contrast with showAllNotes(), which forces every note open on explicit request.
function openAllNotes() {
  for (const n of notes) if (!n.deletedAt && n.open !== false) createNoteWindow(n);
}

function showAllNotes() {
  for (const n of notes) {
    if (n.deletedAt) continue;
    n.open = true;
    n.closedAt = null;
    createNoteWindow(n);
  }
  persist();
  notifyChanged();
}

function hideAllNotes() {
  for (const [noteId, win] of noteWindows) {
    if (win.isDestroyed()) continue;
    const n = getNote(noteId);
    if (n) {
      n.open = false;
      n.closedAt = Date.now();
    }
    win.close();
  }
  persist();
  notifyChanged();
}

function openSearchWindow() {
  if (searchWindow && !searchWindow.isDestroyed()) {
    searchWindow.show();
    searchWindow.focus();
    return;
  }
  searchWindow = new BrowserWindow({
    width: 420,
    height: 540,
    frame: false,
    resizable: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  loadRole(searchWindow, 'search');
  searchWindow.once('ready-to-show', () => searchWindow.show());
  searchWindow.on('closed', () => {
    searchWindow = null;
  });
}

function openTrashWindow() {
  if (trashWindow && !trashWindow.isDestroyed()) {
    trashWindow.show();
    trashWindow.focus();
    return;
  }
  trashWindow = new BrowserWindow({
    width: 420,
    height: 540,
    frame: false,
    resizable: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  loadRole(trashWindow, 'trash');
  trashWindow.once('ready-to-show', () => trashWindow.show());
  trashWindow.on('closed', () => {
    trashWindow = null;
  });
}

function buildTrayMenu() {
  const recentlyClosed = notes
    .filter((n) => !n.deletedAt && n.open === false && n.closedAt)
    .sort((a, b) => b.closedAt - a.closedAt)
    .slice(0, 8);
  const recentSubmenu = recentlyClosed.length
    ? recentlyClosed.map((n) => ({
        label: `${previewForNote(n).slice(0, 40) || '(empty note)'} — ${new Date(n.closedAt).toLocaleTimeString()}`,
        click: () => focusNote(n.id),
      }))
    : [{ label: '(none)', enabled: false }];

  return Menu.buildFromTemplate([
    { label: 'New Note', click: () => createNewNote() },
    { label: 'Search Notes…', click: openSearchWindow },
    { label: 'Recently Closed', submenu: recentSubmenu },
    { type: 'separator' },
    { label: 'Show All Notes', click: showAllNotes },
    { label: 'Hide All Notes', click: hideAllNotes },
    { type: 'separator' },
    { label: 'Trash', click: openTrashWindow },
    { type: 'separator' },
    {
      label: 'Quit Punchout Sticky Notes',
      click: () => {
        app.isQuiting = true;
        app.quit();
      },
    },
  ]);
}

function createTray() {
  const iconPath = path.join(__dirname, 'icon.png');
  let icon = nativeImage.createEmpty();
  try {
    icon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  } catch (err) {
    console.error('Failed to load tray icon:', err);
  }
  tray = new Tray(icon);
  tray.setToolTip('Punchout Sticky Notes');
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', () => createNewNote());
}

// ---- IPC: notes ----
ipcMain.handle('notes:list', () => notes.filter((n) => !n.deletedAt).map(serializeNote));
ipcMain.handle('notes:listTrash', () => notes.filter((n) => n.deletedAt).map(serializeNote));
ipcMain.handle('notes:get', (_e, id) => {
  const n = getNote(id);
  return n ? serializeNote(n) : null;
});
ipcMain.handle('notes:create', (_e, templateKey, anchorId) => createNewNote(templateKey, anchorId));
ipcMain.handle('notes:update', (_e, id, patch) => {
  const n = getNote(id);
  if (!n) return null;
  Object.assign(n, patch, { updatedAt: Date.now() });
  if (Object.prototype.hasOwnProperty.call(patch, 'reminder')) {
    armReminder(n);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'color')) {
    const win = noteWindows.get(id);
    if (win && !win.isDestroyed()) win.setBackgroundColor(colorHex(n.color));
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'alwaysOnTop')) {
    const win = noteWindows.get(id);
    if (win && !win.isDestroyed()) win.setAlwaysOnTop(!!n.alwaysOnTop);
  }
  persist();
  notifyChanged();
  return serializeNote(n);
});
ipcMain.handle('notes:delete', (_e, id) => {
  const n = getNote(id);
  if (!n) return false;
  n.deletedAt = Date.now();
  const t = reminderTimers.get(id);
  if (t) {
    clearTimeout(t);
    reminderTimers.delete(id);
  }
  closeNoteWindow(id);
  persist();
  notifyChanged();
  return true;
});
ipcMain.handle('notes:restore', (_e, id) => {
  const n = getNote(id);
  if (!n) return null;
  n.deletedAt = null;
  n.open = true;
  n.closedAt = null;
  n.updatedAt = Date.now();
  persist();
  createNoteWindow(n);
  armReminder(n);
  notifyChanged();
  return serializeNote(n);
});
ipcMain.handle('notes:purge', (_e, id) => {
  try {
    fs.rmSync(attachmentsDir(id), { recursive: true, force: true });
  } catch {
    /* best-effort cleanup */
  }
  try {
    fs.rmSync(backgroundsDir(id), { recursive: true, force: true });
  } catch {
    /* best-effort cleanup */
  }
  noteKeys.delete(id);
  notes = notes.filter((n) => n.id !== id);
  persist();
  notifyChanged();
  return true;
});
ipcMain.handle('notes:purgeAll', () => {
  for (const n of notes) {
    if (!n.deletedAt) continue;
    try {
      fs.rmSync(attachmentsDir(n.id), { recursive: true, force: true });
    } catch {
      /* best-effort cleanup */
    }
    try {
      fs.rmSync(backgroundsDir(n.id), { recursive: true, force: true });
    } catch {
      /* best-effort cleanup */
    }
    noteKeys.delete(n.id);
  }
  notes = notes.filter((n) => !n.deletedAt);
  persist();
  notifyChanged();
  return true;
});
ipcMain.handle('notes:exportAll', async () => {
  const active = notes.filter((n) => !n.deletedAt);
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Export all notes',
    defaultPath: 'punchout-sticky-notes-backup.json',
    filters: [
      { name: 'JSON Backup', extensions: ['json'] },
      { name: 'Markdown', extensions: ['md'] },
    ],
  });
  if (canceled || !filePath) return { canceled: true };
  if (filePath.toLowerCase().endsWith('.md')) {
    const md = active
      .map((n) => {
        const title = `Note (${new Date(n.createdAt).toLocaleString()})`;
        const body = n.locked
          ? '_(locked note — content not exported)_'
          : n.pages
              .map((p) =>
                p.mode === 'checklist'
                  ? (p.items || []).map((it) => `- [${it.done ? 'x' : ' '}] ${it.text}`).join('\n')
                  : stripHtml(p.text),
              )
              .join('\n\n');
        return `## ${title}\n\n${body}\n`;
      })
      .join('\n---\n\n');
    fs.writeFileSync(filePath, md, 'utf-8');
  } else {
    fs.writeFileSync(filePath, JSON.stringify(active.map(serializeNote), null, 2), 'utf-8');
  }
  return { canceled: false, filePath };
});

// Suggests mm-dd-yyyy-01, -02, -03… for "Save note as", so filing several notes from the
// same day sorts and stacks predictably in a folder. The counter resets when the date changes
// and starts over at app restart (a same-day re-collision just hits the OS's normal
// overwrite-confirmation prompt, which is an acceptable fallback for this) — the user can
// always rename in the save dialog itself, this is only the starting suggestion.
let saveCounter = { date: null, n: 0 };
function nextSaveFilename() {
  const now = new Date();
  const pad = (x) => String(x).padStart(2, '0');
  const dateStr = `${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${now.getFullYear()}`;
  if (saveCounter.date !== dateStr) saveCounter = { date: dateStr, n: 0 };
  saveCounter.n += 1;
  return `${dateStr}-${pad(saveCounter.n)}`;
}

function plainTextForNote(n) {
  return n.pages
    .map((p) =>
      p.mode === 'checklist'
        ? (p.items || []).map((it) => `${it.done ? '[x]' : '[ ]'} ${it.text}`).join('\n')
        : stripHtml(p.text),
    )
    .join('\n\n---\n\n');
}

ipcMain.handle('notes:saveNoteAs', async (_e, id) => {
  const n = getNote(id);
  if (!n) return { canceled: true };
  if (n.locked) return { canceled: true, error: 'Unlock the note before saving it as a file.' };
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Save note as',
    defaultPath: `${nextSaveFilename()}.txt`,
    filters: [
      { name: 'Text', extensions: ['txt'] },
      { name: 'Markdown', extensions: ['md'] },
    ],
  });
  if (canceled || !filePath) return { canceled: true };
  fs.writeFileSync(filePath, plainTextForNote(n), 'utf-8');
  return { canceled: false, filePath };
});

// Hands off to the user's own default email app via a mailto: link (pre-filled subject/body,
// nothing sent automatically) rather than sending mail directly — sending mail ourselves would
// require storing SMTP/account credentials, which conflicts with the whole no-account design.
ipcMain.handle('notes:emailNote', (_e, id) => {
  const n = getNote(id);
  if (!n) return { ok: false };
  if (n.locked) return { ok: false, error: 'Unlock the note before emailing it.' };
  const subject = encodeURIComponent(previewForNote(n).slice(0, 60) || 'Sticky note');
  const body = encodeURIComponent(plainTextForNote(n));
  shell.openExternal(`mailto:?subject=${subject}&body=${body}`);
  return { ok: true };
});

// ---- IPC: pages ----
ipcMain.handle('notes:addPage', (_e, id) => {
  const n = getNote(id);
  if (!n) return null;
  n.pages.push({ id: crypto.randomUUID(), mode: 'text', text: '', items: [] });
  n.activePage = n.pages.length - 1;
  n.updatedAt = Date.now();
  persist();
  notifyChanged();
  return serializeNote(n);
});
ipcMain.handle('notes:removePage', (_e, id, pageIndex) => {
  const n = getNote(id);
  if (!n || n.pages.length <= 1) return n ? serializeNote(n) : null;
  n.pages.splice(pageIndex, 1);
  n.activePage = Math.max(0, Math.min(n.activePage, n.pages.length - 1));
  n.updatedAt = Date.now();
  persist();
  notifyChanged();
  return serializeNote(n);
});
ipcMain.handle('notes:setActivePage', (_e, id, index) => {
  const n = getNote(id);
  if (!n) return null;
  n.activePage = Math.max(0, Math.min(index, n.pages.length - 1));
  persist();
  return serializeNote(n);
});
ipcMain.handle('notes:updatePage', (_e, id, pageIndex, patch) => {
  const n = getNote(id);
  if (!n || !n.pages[pageIndex]) return null;
  Object.assign(n.pages[pageIndex], patch);
  n.updatedAt = Date.now();
  persist();
  notifyChanged();
  return serializeNote(n);
});
ipcMain.handle('notes:setTags', (_e, id, tags) => {
  const n = getNote(id);
  if (!n) return null;
  n.tags = tags;
  n.updatedAt = Date.now();
  persist();
  notifyChanged();
  return serializeNote(n);
});
ipcMain.handle('notes:applyTemplate', (_e, id, templateKey) => {
  const n = getNote(id);
  if (!n) return null;
  const page = pageFromTemplateKey(templateKey);
  n.pages[n.activePage] = { id: n.pages[n.activePage].id, ...page };
  n.updatedAt = Date.now();
  persist();
  notifyChanged();
  return serializeNote(n);
});

// ---- IPC: custom templates ----
ipcMain.handle('templates:list', () => customTemplates);
ipcMain.handle('templates:save', (_e, name, page) => {
  const trimmed = (name || '').trim();
  if (!trimmed) return { ok: false, error: 'Name required' };
  const template = {
    id: crypto.randomUUID(),
    name: trimmed,
    mode: page.mode,
    text: page.text || '',
    items: page.items || [],
    createdAt: Date.now(),
  };
  customTemplates.push(template);
  persistTemplates();
  return { ok: true, template };
});
ipcMain.handle('templates:rename', (_e, id, name) => {
  const t = customTemplates.find((x) => x.id === id);
  if (t && name && name.trim()) {
    t.name = name.trim();
    persistTemplates();
  }
  return t || null;
});
ipcMain.handle('templates:remove', (_e, id) => {
  customTemplates = customTemplates.filter((t) => t.id !== id);
  persistTemplates();
  return true;
});

// ---- IPC: locking ----
ipcMain.handle('notes:lock', (_e, id, passphrase) => {
  const n = getNote(id);
  if (!n) return { ok: false, error: 'Note not found' };
  if (!passphrase || passphrase.length < 4) return { ok: false, error: 'Passphrase must be at least 4 characters' };
  const salt = crypto.randomBytes(16).toString('hex');
  const key = deriveKey(passphrase, salt);
  n.locked = true;
  n.lock = { salt, ...encryptPages(n.pages, key) };
  n.updatedAt = Date.now();
  noteKeys.set(id, key);
  persist();
  notifyChanged();
  return { ok: true, note: serializeNote(n) };
});
ipcMain.handle('notes:unlock', (_e, id, passphrase) => {
  const n = getNote(id);
  if (!n) return { ok: false, error: 'Note not found' };
  if (!n.locked || !n.lock) return { ok: true, note: serializeNote(n) };
  try {
    const key = deriveKey(passphrase, n.lock.salt);
    n.pages = decryptPages(n.lock, key);
    noteKeys.set(id, key);
    return { ok: true, note: serializeNote(n) };
  } catch {
    return { ok: false, error: 'Incorrect passphrase' };
  }
});
ipcMain.handle('notes:removeLock', (_e, id, passphrase) => {
  const n = getNote(id);
  if (!n) return { ok: false, error: 'Note not found' };
  if (!n.locked) return { ok: true, note: serializeNote(n) };
  try {
    const key = deriveKey(passphrase, n.lock.salt);
    n.pages = decryptPages(n.lock, key);
    n.locked = false;
    n.lock = null;
    n.updatedAt = Date.now();
    noteKeys.delete(id);
    persist();
    notifyChanged();
    return { ok: true, note: serializeNote(n) };
  } catch {
    return { ok: false, error: 'Incorrect passphrase' };
  }
});

// ---- IPC: attachments ----
ipcMain.handle('notes:addAttachment', async (_e, id) => {
  const n = getNote(id);
  if (!n) return null;
  const { canceled, filePaths } = await dialog.showOpenDialog({ properties: ['openFile'] });
  if (canceled || !filePaths.length) return serializeNote(n);
  const src = filePaths[0];
  const attId = crypto.randomUUID();
  const ext = path.extname(src);
  const dir = attachmentsDir(id);
  fs.mkdirSync(dir, { recursive: true });
  const storedName = `${attId}${ext}`;
  fs.copyFileSync(src, path.join(dir, storedName));
  n.attachments.push({
    id: attId,
    filename: path.basename(src),
    storedName,
    size: fs.statSync(src).size,
    addedAt: Date.now(),
  });
  n.updatedAt = Date.now();
  persist();
  notifyChanged();
  return serializeNote(n);
});
ipcMain.handle('notes:removeAttachment', (_e, id, attachmentId) => {
  const n = getNote(id);
  if (!n) return null;
  const att = n.attachments.find((a) => a.id === attachmentId);
  if (att) {
    try {
      fs.unlinkSync(path.join(attachmentsDir(id), att.storedName));
    } catch {
      /* best-effort cleanup */
    }
  }
  n.attachments = n.attachments.filter((a) => a.id !== attachmentId);
  n.updatedAt = Date.now();
  persist();
  notifyChanged();
  return serializeNote(n);
});
ipcMain.handle('notes:openAttachment', (_e, id, attachmentId) => {
  const n = getNote(id);
  const att = n && n.attachments.find((a) => a.id === attachmentId);
  if (!att) return false;
  shell.openPath(path.join(attachmentsDir(id), att.storedName));
  return true;
});

// ---- IPC: background image (e.g. a company logo watermark) ----
ipcMain.handle('notes:setBackgroundImage', async (_e, id) => {
  const n = getNote(id);
  if (!n) return null;
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Choose a background image',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }],
  });
  if (canceled || !filePaths.length) return serializeNote(n);
  const src = filePaths[0];
  const dir = backgroundsDir(id);
  fs.mkdirSync(dir, { recursive: true });
  try {
    for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f)); // one background per note
  } catch {
    /* best-effort cleanup */
  }
  const storedName = `bg${path.extname(src)}`;
  fs.copyFileSync(src, path.join(dir, storedName));
  n.backgroundImage = { storedName, filename: path.basename(src) };
  if (n.backgroundOpacity == null) n.backgroundOpacity = 0.12;
  n.updatedAt = Date.now();
  persist();
  notifyChanged();
  return serializeNote(n);
});
ipcMain.handle('notes:removeBackgroundImage', (_e, id) => {
  const n = getNote(id);
  if (!n) return null;
  try {
    fs.rmSync(backgroundsDir(id), { recursive: true, force: true });
  } catch {
    /* best-effort cleanup */
  }
  n.backgroundImage = null;
  n.updatedAt = Date.now();
  persist();
  notifyChanged();
  return serializeNote(n);
});

// ---- IPC: windows ----
ipcMain.handle('window:focusNote', (_e, id) => {
  focusNote(id);
  return true;
});
ipcMain.handle('window:closeNote', (_e, id) => {
  closeNoteWindow(id);
  return true;
});
ipcMain.on('window:closeSelf', (e, noteId) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win) return;
  // Only note windows pass a noteId (Search/Trash windows call this with none) — closing a
  // note this way is a deliberate "hide until I reopen it" action, so it must not silently
  // come back the next time the app starts.
  const n = noteId && getNote(noteId);
  if (n) {
    n.open = false;
    n.closedAt = Date.now();
    n.updatedAt = Date.now();
    persist();
  }
  win.close();
});
ipcMain.handle('window:openSearch', () => {
  openSearchWindow();
  return true;
});
ipcMain.handle('window:openTrash', () => {
  openTrashWindow();
  return true;
});
ipcMain.handle('window:newNote', (_e, templateKey, anchorId) => createNewNote(templateKey, anchorId));

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    createNewNote();
  });

  app.whenReady().then(() => {
    loadNotes();
    loadTemplates();
    createTray();
    openAllNotes();
    if (notes.filter((n) => !n.deletedAt).length === 0) createNewNote();
    for (const n of notes) armReminder(n);
    globalShortcut.register('CommandOrControl+Alt+N', () => createNewNote());
  });

  app.on('window-all-closed', () => {
    // Deliberately a no-op: the app keeps running via the tray icon even with every
    // note window closed, same as Notezilla — closing a note's window just hides it,
    // it does not quit the app or delete the note.
  });

  app.on('before-quit', () => {
    app.isQuiting = true;
    flushPersist();
  });
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });
}
