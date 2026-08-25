# Punchout Sticky Notes

A free, open-source, offline desktop sticky notes app for Windows. No account, no cloud,
no subscription — notes live entirely on your machine.

Built to cover what people actually use apps like Notezilla and Simple Sticky Notes for
(desktop-pinned notes, reminders tied to a note, checklists, quick search, an undo-friendly
trash) without a paid tier, a login, or any telemetry.

## Screenshots

| | |
|---|---|
| ![A sticky note](screenshots/note-basic.png) | ![The note's More menu](screenshots/more-menu.png) |
| ![Color picker](screenshots/color-picker.png) | ![Reminder with repeat option](screenshots/reminder.png) |
| ![Tray menu](screenshots/tray-menu.png) | |

## Features

- Draggable, resizable sticky notes that live on your desktop, each its own window
- Six color themes (five classic sticky colors + a dark skin)
- Rich text (bold/italic/underline) or checklist mode, with multiple pages/tabs per note
- Pin any note always-on-top
- Reminders — one-time or repeating (daily/weekly/monthly), with snooze, as a Windows
  notification
- Tags for organizing notes beyond color
- Protect a note with a passphrase (encrypted at rest)
- Attach files to a note, or set a faint background image (e.g. a logo) behind the text
- Built-in templates (Checklist, To-do List, Meeting Notes, While You Were Out, Missed Phone
  Call) plus your own custom saved templates
- Global hotkey (`Ctrl+Alt+N`) to create a new note from anywhere
- Tray icon: new note, search, recently closed, show/hide all notes, trash, quit
- Search palette across all notes and tags
- Trash with restore (soft delete — nothing is gone until you empty the trash)
- Save an individual note as a file, or hand it off to your email app to send
- Export all notes to Markdown or a full JSON backup
- 100% offline — notes are stored locally at `%APPDATA%/punchout-sticky-notes/notes.json`,
  with atomic saves and an automatic backup file so a crash or power loss can't corrupt it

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
