# Punchout Sticky Notes

A free, open-source, offline desktop sticky notes app for Windows. No account, no cloud,
no subscription — notes live entirely on your machine.

Built to cover what people actually use apps like Notezilla and Simple Sticky Notes for
(desktop-pinned notes, reminders tied to a note, checklists, quick search, an undo-friendly
trash) without a paid tier, a login, or any telemetry.

## Features

- Draggable, resizable sticky notes that live on your desktop, each its own window
- Six color themes (five classic sticky colors + a dark skin)
- Rich text (bold/italic/underline) or checklist mode per note
- Pin any note always-on-top
- Reminders — set a date/time on a note and get a Windows notification when it's due
- Global hotkey (`Ctrl+Alt+N`) to create a new note from anywhere
- Tray icon: new note, search, show/hide all notes, trash, quit
- Search palette across all notes
- Trash with restore (soft delete — nothing is gone until you empty the trash)
- Export all notes to Markdown or a full JSON backup
- 100% offline — notes are stored locally at `%APPDATA%/punchout-sticky-notes/notes.json`

## Development

```
npm install
npm run electron:dev
```

This runs the Vite dev server and launches the Electron app pointed at it.

## Packaging

```
npm run dist:win
```

Produces a Windows NSIS installer in `dist-installer/`.

## Project layout

- `electron/main.cjs` — main process: owns the notes store (JSON file), creates/destroys one
  window per note, tray icon, global shortcut, reminder scheduling, all IPC handlers.
- `electron/preload.cjs` — exposes `window.stickyNotes.*` to the renderer.
- `src/` — renderer (React + Vite). One bundle serves three window "roles" (`note`, `search`,
  `trash`) picked via a `?role=` query param — see `src/App.jsx`.

## License

GPL-3.0-or-later — see `LICENSE`. Free to use, modify, and share; any distributed modified
version must also stay open source under GPL-3.0.
