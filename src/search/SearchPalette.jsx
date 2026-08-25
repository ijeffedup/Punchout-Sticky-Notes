import { useEffect, useMemo, useState } from 'react';
import './SearchPalette.css';

function stripHtml(html) {
  const div = document.createElement('div');
  div.innerHTML = html || '';
  return div.textContent || '';
}

function notePreview(n) {
  if (n.locked) return '🔒 Locked note';
  const text = (n.pages || [])
    .map((p) => (p.mode === 'checklist' ? (p.items || []).map((it) => it.text).join(', ') : stripHtml(p.text)))
    .filter(Boolean)
    .join(' · ');
  return text.trim() || '(empty note)';
}

function searchHaystack(n, preview) {
  return `${preview} ${(n.tags || []).join(' ')}`.toLowerCase();
}

export default function SearchPalette() {
  const [notes, setNotes] = useState([]);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const refresh = () => window.stickyNotes.list().then(setNotes);
    refresh();
    return window.stickyNotes.onChanged(refresh);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const withPreview = notes.map((n) => ({ n, preview: notePreview(n) }));
    const list = q ? withPreview.filter(({ n, preview }) => searchHaystack(n, preview).includes(q)) : withPreview;
    return list.sort((a, b) => b.n.updatedAt - a.n.updatedAt);
  }, [notes, query]);

  return (
    <div className="palette">
      <div className="palette-header">
        <input
          autoFocus
          className="palette-search"
          placeholder="Search notes or tags…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className="palette-close" onClick={() => window.stickyNotes.closeSelf()}>
          ✕
        </button>
      </div>
      <div className="palette-actions">
        <button onClick={() => window.stickyNotes.newNote()}>+ New Note</button>
        <button onClick={() => window.stickyNotes.openTrash()}>Trash</button>
        <button onClick={() => window.stickyNotes.exportAll()}>Export All…</button>
      </div>
      <ul className="palette-list">
        {filtered.map(({ n, preview }) => (
          <li key={n.id} className={`palette-item note-${n.color}`} onClick={() => window.stickyNotes.focusNote(n.id)}>
            <span className="palette-dot" />
            <span className="palette-text">{preview.slice(0, 80)}</span>
            {n.pages && n.pages.length > 1 && <span className="palette-badge">{n.pages.length}p</span>}
            {(n.tags || []).length > 0 && <span className="palette-badge">{n.tags.join(', ')}</span>}
          </li>
        ))}
        {filtered.length === 0 && <li className="palette-empty">No notes found.</li>}
      </ul>
    </div>
  );
}
