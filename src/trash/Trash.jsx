import { useEffect, useState } from 'react';
import './Trash.css';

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

export default function Trash() {
  const [notes, setNotes] = useState([]);

  useEffect(() => {
    const refresh = () => window.stickyNotes.listTrash().then(setNotes);
    refresh();
    return window.stickyNotes.onChanged(refresh);
  }, []);

  const restore = (id) => window.stickyNotes.restore(id);
  const purge = (id) => {
    if (confirm('Delete this note forever? This cannot be undone.')) window.stickyNotes.purge(id);
  };
  const purgeAll = () => {
    if (notes.length && confirm(`Permanently delete all ${notes.length} note(s) in Trash?`)) {
      window.stickyNotes.purgeAll();
    }
  };

  return (
    <div className="trash">
      <div className="trash-header">
        <span>Trash</span>
        <button className="trash-close" onClick={() => window.stickyNotes.closeSelf()}>
          ✕
        </button>
      </div>
      <div className="trash-actions">
        <button onClick={purgeAll} disabled={!notes.length}>
          Empty Trash
        </button>
      </div>
      <ul className="trash-list">
        {notes.map((n) => (
          <li key={n.id} className={`trash-item note-${n.color}`}>
            <span className="trash-text">{notePreview(n).slice(0, 70)}</span>
            <div className="trash-item-actions">
              <button onClick={() => restore(n.id)}>Restore</button>
              <button onClick={() => purge(n.id)}>Delete forever</button>
            </div>
          </li>
        ))}
        {notes.length === 0 && <li className="trash-empty">Trash is empty.</li>}
      </ul>
    </div>
  );
}
