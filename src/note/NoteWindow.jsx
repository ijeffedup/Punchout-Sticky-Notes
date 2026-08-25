import { useCallback, useEffect, useRef, useState } from 'react';
import './NoteWindow.css';

const COLORS = ['yellow', 'pink', 'blue', 'green', 'purple', 'dark'];
const TEMPLATES = [
  { key: 'checklist', label: 'Checklist' },
  { key: 'todo', label: 'To-do list' },
  { key: 'meeting', label: 'Meeting notes' },
  { key: 'whileYouWereOut', label: 'While You Were Out' },
  { key: 'missedCall', label: 'Missed Phone Call' },
];
const REPEATS = [
  { value: 'none', label: 'One time' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
];

function useDebouncedCallback(fn, delay) {
  const timer = useRef(null);
  return useCallback(
    (...args) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => fn(...args), delay);
    },
    [fn, delay],
  );
}

function toLocalInputValue(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function linkifyHtml(html) {
  const urlPattern = /((https?:\/\/|www\.)[^\s<]+[^\s<.,;:!?)'"])/gi;
  // Split around any existing <a>...</a> so we never double-wrap an already-linked URL.
  return html
    .split(/(<a\b[^>]*>.*?<\/a>)/gi)
    .map((part) => {
      if (/^<a\b/i.test(part)) return part;
      return part.replace(urlPattern, (match) => {
        const href = match.startsWith('http') ? match : `https://${match}`;
        return `<a href="${href}" target="_blank" rel="noopener noreferrer">${match}</a>`;
      });
    })
    .join('');
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function NoteWindow({ id }) {
  const [note, setNote] = useState(null);
  const [showColors, setShowColors] = useState(false);
  const [showReminder, setShowReminder] = useState(false);
  const [reminderDraft, setReminderDraft] = useState('');
  const [repeatDraft, setRepeatDraft] = useState('none');
  const [showMore, setShowMore] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [customTemplates, setCustomTemplates] = useState([]);
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [tagDraft, setTagDraft] = useState('');
  const [showTagEditor, setShowTagEditor] = useState(false);
  const [lockForm, setLockForm] = useState(null); // 'set' | 'remove' | null
  const [lockPass, setLockPass] = useState('');
  const [lockPass2, setLockPass2] = useState('');
  const [lockError, setLockError] = useState('');
  const [unlockPass, setUnlockPass] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [showBgPopover, setShowBgPopover] = useState(false);
  const editorRef = useRef(null);

  const refresh = useCallback(() => {
    window.stickyNotes.get(id).then((n) => setNote(n));
  }, [id]);

  useEffect(() => {
    let mounted = true;
    window.stickyNotes.get(id).then((n) => {
      if (mounted) setNote(n);
    });
    return () => {
      mounted = false;
    };
  }, [id]);

  // Other windows (e.g. an unlock elsewhere, or a reminder firing) can change this note —
  // keep this window's copy in sync.
  useEffect(() => window.stickyNotes.onChanged(refresh), [refresh]);

  useEffect(() => {
    if (showTemplates) window.stickyNotes.listTemplates().then(setCustomTemplates);
  }, [showTemplates]);

  const activePage = note?.pages?.[note.activePage];

  // Seed the contentEditable's DOM only when the note/page/mode changes — never on every
  // keystroke, or the caret would jump.
  useEffect(() => {
    if (editorRef.current && activePage && activePage.mode === 'text') {
      editorRef.current.innerHTML = activePage.text || '';
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note?.id, note?.activePage, activePage?.mode]);

  const persist = useDebouncedCallback((patch) => {
    window.stickyNotes.update(id, patch);
  }, 300);
  const persistPage = useDebouncedCallback((pageIndex, patch) => {
    window.stickyNotes.updatePage(id, pageIndex, patch);
  }, 300);

  const patchNote = (patch) => {
    setNote((prev) => (prev ? { ...prev, ...patch } : prev));
    persist(patch);
  };
  const patchPage = (patch) => {
    setNote((prev) => {
      if (!prev) return prev;
      const pages = prev.pages.map((p, i) => (i === prev.activePage ? { ...p, ...patch } : p));
      return { ...prev, pages };
    });
    persistPage(note.activePage, patch);
  };

  if (!note) return null;

  if (note.needsUnlock) {
    return (
      <UnlockScreen
        note={note}
        pass={unlockPass}
        setPass={setUnlockPass}
        error={unlockError}
        onClose={() => window.stickyNotes.closeSelf(id)}
        onUnlock={async () => {
          const res = await window.stickyNotes.unlock(id, unlockPass);
          if (res.ok) {
            setNote(res.note);
            setUnlockPass('');
            setUnlockError('');
          } else {
            setUnlockError(res.error || 'Incorrect passphrase');
          }
        }}
      />
    );
  }

  const onTextInput = () => {
    persistPage(note.activePage, { text: editorRef.current.innerHTML });
  };
  const onEditorBlur = () => {
    const linked = linkifyHtml(editorRef.current.innerHTML);
    if (linked !== editorRef.current.innerHTML) editorRef.current.innerHTML = linked;
    onTextInput();
  };
  const onEditorClick = (e) => {
    const link = e.target.closest('a');
    if (link) {
      e.preventDefault();
      window.open(link.href, '_blank');
    }
  };

  const toggleMode = () => patchPage({ mode: activePage.mode === 'checklist' ? 'text' : 'checklist' });
  const setColor = (color) => {
    patchNote({ color });
    setShowColors(false);
  };
  const togglePin = () => patchNote({ alwaysOnTop: !note.alwaysOnTop });

  const openReminder = () => {
    setReminderDraft(note.reminder ? toLocalInputValue(note.reminder.snoozedUntil || note.reminder.time) : '');
    setRepeatDraft(note.reminder?.repeat || 'none');
    setShowReminder((s) => !s);
    setShowMore(false);
  };
  const applyReminder = () => {
    if (!reminderDraft) return;
    const ts = new Date(reminderDraft).getTime();
    if (Number.isNaN(ts)) return;
    patchNote({ reminder: { time: ts, repeat: repeatDraft } });
    setShowReminder(false);
  };
  const clearReminder = () => {
    patchNote({ reminder: null });
    setShowReminder(false);
  };

  const addItem = (text) => {
    patchPage({ items: [...(activePage.items || []), { id: crypto.randomUUID(), text, done: false }] });
  };
  const updateItem = (itemId, patch) => {
    patchPage({ items: (activePage.items || []).map((it) => (it.id === itemId ? { ...it, ...patch } : it)) });
  };
  const removeItem = (itemId) => {
    patchPage({ items: (activePage.items || []).filter((it) => it.id !== itemId) });
  };

  const format = (cmd) => {
    document.execCommand(cmd);
    onTextInput();
  };

  const deleteNote = async () => {
    await window.stickyNotes.remove(id);
    window.stickyNotes.closeSelf(id);
  };

  const applyTemplate = async (key) => {
    const updated = await window.stickyNotes.applyTemplate(id, key);
    setNote(updated);
    // The contentEditable DOM only gets reseeded by the effect above when the note/page/mode
    // changes — applying a template while already in text mode wouldn't otherwise touch it.
    const newActivePage = updated.pages[updated.activePage];
    if (newActivePage.mode === 'text' && editorRef.current) {
      editorRef.current.innerHTML = newActivePage.text || '';
    }
    setShowTemplates(false);
    setShowMore(false);
  };

  const saveAsTemplate = async () => {
    const name = templateName.trim();
    if (!name) return;
    await window.stickyNotes.saveTemplate(name, {
      mode: activePage.mode,
      text: activePage.text,
      items: activePage.items,
    });
    setTemplateName('');
    setShowSaveTemplate(false);
  };

  const removeCustomTemplate = async (templateId) => {
    await window.stickyNotes.removeTemplate(templateId);
    setCustomTemplates((prev) => prev.filter((t) => t.id !== templateId));
  };

  const addPage = async () => setNote(await window.stickyNotes.addPage(id));
  const removePage = async (index) => setNote(await window.stickyNotes.removePage(id, index));
  const setActivePage = async (index) => setNote(await window.stickyNotes.setActivePage(id, index));

  const addTag = () => {
    const t = tagDraft.trim();
    if (!t) return;
    const tags = Array.from(new Set([...(note.tags || []), t]));
    patchNote({ tags });
    setTagDraft('');
  };
  const removeTag = (t) => patchNote({ tags: (note.tags || []).filter((x) => x !== t) });

  const submitLock = async () => {
    setLockError('');
    if (lockForm === 'set') {
      if (lockPass.length < 4) return setLockError('Passphrase must be at least 4 characters.');
      if (lockPass !== lockPass2) return setLockError('Passphrases do not match.');
      const res = await window.stickyNotes.lock(id, lockPass);
      if (res.ok) {
        setNote(res.note);
        setLockForm(null);
        setLockPass('');
        setLockPass2('');
      } else {
        setLockError(res.error || 'Could not lock note.');
      }
    } else if (lockForm === 'remove') {
      const res = await window.stickyNotes.removeLock(id, lockPass);
      if (res.ok) {
        setNote(res.note);
        setLockForm(null);
        setLockPass('');
      } else {
        setLockError(res.error || 'Incorrect passphrase.');
      }
    }
  };

  const addAttachment = async () => setNote(await window.stickyNotes.addAttachment(id));
  const removeAttachment = async (attId) => setNote(await window.stickyNotes.removeAttachment(id, attId));

  const chooseBackground = async () => setNote(await window.stickyNotes.setBackgroundImage(id));
  const removeBackground = async () => setNote(await window.stickyNotes.removeBackgroundImage(id));

  return (
    <div className={`note note-${note.color}`}>
      {note.backgroundImageUrl && (
        <div
          className="note-bg-image"
          style={{ backgroundImage: `url(${note.backgroundImageUrl})`, opacity: note.backgroundOpacity ?? 0.12 }}
        />
      )}
      <div className="note-content">
      <div className="note-header">
        <button className="note-swatch" title="Color" onClick={() => setShowColors((s) => !s)} />
        {showColors && (
          <div className="note-color-popover">
            {COLORS.map((c) => (
              <button key={c} className={`note-swatch-option note-${c}`} onClick={() => setColor(c)} />
            ))}
          </div>
        )}
        <button
          className={`note-icon-btn ${note.alwaysOnTop ? 'active' : ''}`}
          title="Always on top"
          onClick={togglePin}
        >
          📌
        </button>
        <button className={`note-icon-btn ${note.reminder ? 'active' : ''}`} title="Reminder" onClick={openReminder}>
          ⏰
        </button>
        <div className="note-more-wrap">
          <button className="note-icon-btn" title="More" onClick={() => setShowMore((s) => !s)}>
            ⋯
          </button>
          {showMore && (
            <div className="note-more-menu">
              <button onClick={() => { setShowTagEditor(true); setShowMore(false); }}>🏷 Tags</button>
              <button onClick={() => { setShowTemplates(true); setShowMore(false); }}>📋 Apply template…</button>
              <button onClick={() => { setShowSaveTemplate(true); setShowMore(false); }}>💾 Save as template…</button>
              <button onClick={addAttachment}>📎 Add attachment…</button>
              <button onClick={() => { setShowBgPopover(true); setShowMore(false); }}>🖼 Background image…</button>
              {note.locked ? (
                <button onClick={() => { setLockForm('remove'); setShowMore(false); }}>🔓 Remove protection…</button>
              ) : (
                <button onClick={() => { setLockForm('set'); setShowMore(false); }}>🔒 Protect with passphrase…</button>
              )}
              <button onClick={() => window.stickyNotes.saveNoteAs(id)}>💾 Save note as file…</button>
              <button onClick={() => window.stickyNotes.emailNote(id)}>📧 Email note…</button>
            </div>
          )}
        </div>
        <div className="note-header-spacer" />
        <button className="note-icon-btn" title="New Note" onClick={() => window.stickyNotes.newNote(undefined, id)}>
          ＋
        </button>
        <button className="note-icon-btn" title="Move to Trash" onClick={deleteNote}>
          🗑
        </button>
        <button className="note-icon-btn" title="Close" onClick={() => window.stickyNotes.closeSelf(id)}>
          ✕
        </button>
      </div>

      {showReminder && (
        <div className="note-reminder-popover">
          <input
            type="datetime-local"
            value={reminderDraft}
            min={toLocalInputValue(Date.now())}
            onChange={(e) => setReminderDraft(e.target.value)}
          />
          <select value={repeatDraft} onChange={(e) => setRepeatDraft(e.target.value)}>
            {REPEATS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
          <div className="note-reminder-actions">
            <button className="note-reminder-set" disabled={!reminderDraft} onClick={applyReminder}>
              Set Reminder
            </button>
            {note.reminder && (
              <button className="note-reminder-clear" onClick={clearReminder}>
                Clear
              </button>
            )}
          </div>
          {note.reminder && (
            <div className="note-reminder-status">
              {note.reminder.repeat !== 'none' ? `Repeats ${note.reminder.repeat}, next ` : 'Set for '}
              {new Date(note.reminder.snoozedUntil || note.reminder.time).toLocaleString()}
            </div>
          )}
        </div>
      )}

      {showTemplates && (
        <Popover onClose={() => setShowTemplates(false)} title="Apply template to this note">
          <p className="note-lock-note">This replaces the current page's content.</p>
          {TEMPLATES.map((t) => (
            <button key={t.key} className="note-menu-item" onClick={() => applyTemplate(t.key)}>
              {t.label}
            </button>
          ))}
          {customTemplates.length > 0 && (
            <>
              <div className="note-template-divider">Your templates</div>
              {customTemplates.map((t) => (
                <div key={t.id} className="note-template-row">
                  <button className="note-menu-item" onClick={() => applyTemplate(`custom:${t.id}`)}>
                    {t.name}
                  </button>
                  <button
                    className="note-template-delete"
                    title="Delete this template"
                    onClick={() => removeCustomTemplate(t.id)}
                  >
                    🗑
                  </button>
                </div>
              ))}
            </>
          )}
        </Popover>
      )}

      {showSaveTemplate && (
        <Popover onClose={() => setShowSaveTemplate(false)} title="Save as template">
          <p className="note-lock-note">Saves the current page's content as a reusable template.</p>
          <input
            autoFocus
            placeholder="Template name…"
            value={templateName}
            onChange={(e) => setTemplateName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && saveAsTemplate()}
          />
          <button className="note-lock-submit" disabled={!templateName.trim()} onClick={saveAsTemplate}>
            Save
          </button>
        </Popover>
      )}

      {showBgPopover && (
        <Popover onClose={() => setShowBgPopover(false)} title="Background image">
          <p className="note-lock-note">
            A faint background image (e.g. a company logo) behind your note text. Keep the opacity
            low so it doesn't get in the way of reading.
          </p>
          {note.backgroundImage && <div className="note-empty-hint">Current: {note.backgroundImage.filename}</div>}
          <button className="note-menu-item" onClick={chooseBackground}>
            Choose Image…
          </button>
          {note.backgroundImage && (
            <>
              <label className="note-opacity-label">
                Opacity: {Math.round((note.backgroundOpacity ?? 0.12) * 100)}%
                <input
                  type="range"
                  min="2"
                  max="50"
                  value={Math.round((note.backgroundOpacity ?? 0.12) * 100)}
                  onChange={(e) => patchNote({ backgroundOpacity: Number(e.target.value) / 100 })}
                />
              </label>
              <button className="note-menu-item" onClick={removeBackground}>
                Remove image
              </button>
            </>
          )}
        </Popover>
      )}

      {showTagEditor && (
        <Popover onClose={() => setShowTagEditor(false)} title="Tags">
          <div className="note-tag-chips">
            {(note.tags || []).map((t) => (
              <span key={t} className="note-tag-chip">
                {t}
                <button onClick={() => removeTag(t)}>×</button>
              </span>
            ))}
            {(note.tags || []).length === 0 && <span className="note-empty-hint">No tags yet.</span>}
          </div>
          <div className="note-tag-add">
            <input
              placeholder="Add a tag…"
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addTag()}
            />
            <button onClick={addTag}>Add</button>
          </div>
        </Popover>
      )}

      {lockForm && (
        <Popover onClose={() => { setLockForm(null); setLockError(''); }} title={lockForm === 'set' ? 'Protect this note' : 'Remove protection'}>
          {lockForm === 'set' ? (
            <>
              <p className="note-lock-note">
                Locks this note's text with a passphrase. This is a privacy speed bump, not strong
                security — anyone with enough patience and access to your files could still get in.
              </p>
              <input type="password" placeholder="Passphrase" value={lockPass} onChange={(e) => setLockPass(e.target.value)} />
              <input
                type="password"
                placeholder="Confirm passphrase"
                value={lockPass2}
                onChange={(e) => setLockPass2(e.target.value)}
              />
            </>
          ) : (
            <input type="password" placeholder="Enter passphrase" value={lockPass} onChange={(e) => setLockPass(e.target.value)} />
          )}
          {lockError && <div className="note-lock-error">{lockError}</div>}
          <button className="note-lock-submit" onClick={submitLock}>
            {lockForm === 'set' ? 'Lock note' : 'Unlock and remove protection'}
          </button>
        </Popover>
      )}

      {(note.tags || []).length > 0 && (
        <div className="note-tags-row">
          {note.tags.map((t) => (
            <span key={t} className="note-tag-chip readonly">
              {t}
            </span>
          ))}
        </div>
      )}

      <div className="note-page-bar">
        {note.pages.map((p, i) => (
          <button
            key={p.id}
            className={`note-page-tab ${i === note.activePage ? 'active' : ''}`}
            onClick={() => setActivePage(i)}
          >
            {i + 1}
            {note.pages.length > 1 && (
              <span
                className="note-page-close"
                onClick={(e) => {
                  e.stopPropagation();
                  removePage(i);
                }}
              >
                ×
              </span>
            )}
          </button>
        ))}
        <button className="note-page-add" title="Add page" onClick={addPage}>
          +
        </button>
        <div className="note-header-spacer" />
        {activePage.mode === 'text' && (
          <div className="note-toolbar">
            <button onClick={() => format('bold')}>
              <b>B</b>
            </button>
            <button onClick={() => format('italic')}>
              <i>I</i>
            </button>
            <button onClick={() => format('underline')}>
              <u>U</u>
            </button>
          </div>
        )}
        <button className={`note-icon-btn small ${activePage.mode === 'checklist' ? 'active' : ''}`} title="Checklist" onClick={toggleMode}>
          ☑
        </button>
      </div>

      {activePage.mode === 'text' ? (
        <div
          ref={editorRef}
          className="note-editor"
          contentEditable
          suppressContentEditableWarning
          onInput={onTextInput}
          onBlur={onEditorBlur}
          onClick={onEditorClick}
        />
      ) : (
        <ChecklistEditor items={activePage.items || []} onAdd={addItem} onUpdate={updateItem} onRemove={removeItem} />
      )}

      {(note.attachments || []).length > 0 && (
        <div className="note-attachments">
          {note.attachments.map((a) => (
            <span key={a.id} className="note-attachment-chip" title={`${a.filename} (${formatBytes(a.size)})`}>
              <span onClick={() => window.stickyNotes.openAttachment(id, a.id)}>📄 {a.filename}</span>
              <button onClick={() => removeAttachment(a.id)}>×</button>
            </span>
          ))}
        </div>
      )}
      </div>
    </div>
  );
}

function Popover({ title, onClose, children }) {
  return (
    <div className="note-popover">
      <div className="note-popover-header">
        <span>{title}</span>
        <button onClick={onClose}>×</button>
      </div>
      <div className="note-popover-body">{children}</div>
    </div>
  );
}

function UnlockScreen({ note, pass, setPass, error, onUnlock, onClose }) {
  return (
    <div className={`note note-${note.color} note-locked-screen`}>
      <div className="note-header">
        <span className="note-locked-title">🔒 Locked</span>
        <div className="note-header-spacer" />
        <button className="note-icon-btn" title="Close" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="note-unlock-body">
        <input
          type="password"
          autoFocus
          placeholder="Enter passphrase"
          value={pass}
          onChange={(e) => setPass(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && onUnlock()}
        />
        {error && <div className="note-lock-error">{error}</div>}
        <button onClick={onUnlock}>Unlock</button>
      </div>
    </div>
  );
}

function ChecklistEditor({ items, onAdd, onUpdate, onRemove }) {
  const [draft, setDraft] = useState('');
  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    onAdd(text);
    setDraft('');
  };
  return (
    <div className="note-checklist">
      <ul>
        {items.map((it) => (
          <li key={it.id} className={it.done ? 'done' : ''}>
            <input type="checkbox" checked={it.done} onChange={(e) => onUpdate(it.id, { done: e.target.checked })} />
            <input className="checklist-text" value={it.text} onChange={(e) => onUpdate(it.id, { text: e.target.value })} />
            <button className="checklist-remove" onClick={() => onRemove(it.id)}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <input
        className="checklist-add"
        placeholder="Add item…"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit();
        }}
        onBlur={submit}
      />
    </div>
  );
}
