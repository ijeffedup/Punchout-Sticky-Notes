# Punchout Sticky Notes

A free, open-source, offline desktop sticky-notes app (Electron + React/Vite), built as a
personal project by Jeff (Jeff Punches Up). The pitch is deliberately narrow: beat the "simple
desktop sticky notes" category (Notezilla, Simple Sticky Notes) by matching their core
features — desktop-pinned notes, note-anchored reminders, checklists, search, an undoable
trash — while being 100% free, offline, and account-free, which those competitors aren't. Not
competing with the whiteboard/canvas category (Mural, Padlet, Lino, Conceptboard, Boardmix) —
see "Known scope boundaries" below.

## Architecture notes

- **One React bundle, three window roles.** `electron/main.cjs` creates plain `BrowserWindow`s
  for notes, the search palette, and the trash view — all loading the same `index.html`, routed
  in the renderer by a `?role=note|search|trash` query param (`src/App.jsx`). Notes additionally
  carry `?id=<uuid>` so `NoteWindow` knows which note record to load.
- **Main process owns all state; renderer windows are dumb views.** `notes` (an in-memory array,
  loaded from and debounce-saved to `%APPDATA%/punchout-sticky-notes/notes.json`) lives entirely
  in `electron/main.cjs`. Every mutation goes through an `ipcMain.handle('notes:*', ...)` call —
  there is no renderer-side copy of the source of truth, only whatever a given window fetched
  last. Windows that need to stay in sync with changes made elsewhere (Search, Trash) subscribe
  via `window.stickyNotes.onChanged()`, which re-fetches on any `notes:changed` broadcast rather
  than receiving incremental diffs — simple and correct at the note-count scale this app targets;
  revisit only if that becomes a real perf problem.
- **Real OS windows per note, not one canvas.** Each visible note is its own frameless,
  resizable `BrowserWindow` (`skipTaskbar: true`, positioned/sized from the note's saved
  `x/y/width/height`) — this matches how Notezilla/Windows Sticky Notes actually behave (notes
  can sit anywhere on the desktop, independently, above or below other apps) and is a
  deliberate departure from the whiteboard-style single-canvas apps in the "beat" list.
  Dragging/resizing persists via the window's `moved`/`resized` events (`persistBounds` in
  `main.cjs`), debounced through the same `persist()` used for every other note edit.
- **Closing a note's window ≠ deleting the note.** The `✕` button just closes that
  `BrowserWindow` (data stays in the store; reopen via Search or tray "Show All Notes"). The
  trash icon in a note's own header is the actual delete path — it soft-deletes (`deletedAt`
  timestamp) *and* closes the window. `window-all-closed` is a deliberate no-op so the app
  keeps running from the tray even with zero note windows open, same as Notezilla.
- **Reminders are armed in the main process, not the renderer.** `armReminder()` sets a
  `setTimeout` per note with a future `reminder` timestamp (capped at `setTimeout`'s ~24.8-day
  max delay and re-armed on `notes:update`/`notes:restore`/app start) and fires a native
  `Notification` when due. Renderer windows never run their own timers for this — if a
  reminder feels unreliable, check `reminderTimers` in `main.cjs`, not the note component.
- **No shared color-map module.** `COLORS` is defined once in `main.cjs` (CJS, used for each
  `BrowserWindow`'s `backgroundColor` so there's no white flash while a note loads) and again,
  as literal CSS classes, in `NoteWindow.css`/`SearchPalette.css`/`Trash.css`. Small and static
  enough that a shared module across the CJS-main/ESM-renderer boundary wasn't worth it — if a
  color is added or changed, it needs updating in both places.
- **Rich text is intentionally simple**: the text-mode editor is a plain `contentEditable` div
  with `document.execCommand('bold'|'italic'|'underline')` — no rich-text library. This is a
  deliberate scope choice for a sticky-notes app (not a document editor); `execCommand` is
  deprecated but still functional in Chromium/Electron and is fine for this narrow use.
  Content is persisted as raw `innerHTML` in the note's `text` field. URLs typed/pasted into
  the text are auto-wrapped into `<a target="_blank">` on blur (`linkifyHtml`); the editor's
  `onClick` intercepts clicks that land on a link and opens it via `window.open` (routed to
  `shell.openExternal` by `interceptNavigation` in `main.cjs`) instead of the default
  contentEditable behavior of just placing the caret — a deliberate override so a plain click
  opens the link, matching Notezilla-style sticky notes rather than Google Docs' ctrl+click
  convention.
- **No dev-launch `.bat` exists yet** (same as the sibling Punchout PDF Reader project) — Jeff
  isn't hands-on with a terminal; the assistant runs `npm run electron:dev` directly via a
  background shell during development sessions.

## Licensing note

GPL-3.0-or-later was a deliberate choice (not forced by a dependency, unlike Punchout PDF
Reader's AGPL/mupdf situation) — specifically to require that anyone who distributes a modified
version keeps it open source too, rather than allowing a closed-source fork. Don't relicense
without checking first.

## Known scope boundaries (intentional, not gaps to silently fill)

Deliberately **not** building, because they belong to a different product category than what
was scoped: an infinite canvas/board view, pinning notes onto images, multi-device sync,
multi-user/real-time collaboration, OCR. Those map to the whiteboard-style competitors (Mural,
Conceptboard, Boardmix, Lino, Padlet) this app isn't trying to be. Don't add any of these
without checking first — the whole app is scoped around the simpler "notes on your desktop"
category instead.

`electron/icon.png` (256×256, a plain yellow sticky-note square with a folded corner) was
generated programmatically — via a small Node script that hand-builds the PNG chunks and
deflates the pixel buffer with `zlib`, since binary image files can't be authored directly in
a text-editing session. It's deliberately simple (flat colors, no text/logo) — replace it with
real artwork whenever one exists; used by both `createTray()` (resized to 16×16) and
`package.json`'s `build.win.icon` (packaged app/installer icon).
