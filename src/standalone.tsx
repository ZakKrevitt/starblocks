import { createRoot } from 'react-dom/client';
import { PlaySetEditor } from './editor/editor';

createRoot(document.getElementById('root')!).render(<PlaySetEditor syncDocumentTheme />);
