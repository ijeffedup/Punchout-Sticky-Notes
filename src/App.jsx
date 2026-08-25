import NoteWindow from './note/NoteWindow.jsx';
import SearchPalette from './search/SearchPalette.jsx';
import Trash from './trash/Trash.jsx';

// Every BrowserWindow (main process, electron/main.cjs) loads this same bundle, distinguished
// by a `?role=` query param — one Vite build, three window "roles".
export default function App() {
  const params = new URLSearchParams(window.location.search);
  const role = params.get('role') || 'note';

  if (role === 'search') return <SearchPalette />;
  if (role === 'trash') return <Trash />;
  return <NoteWindow id={params.get('id')} />;
}
