import { createRoot } from 'react-dom/client';
import { StarBlocksEditor } from './editor/editor';

createRoot(document.getElementById('root')!).render(<StarBlocksEditor syncDocumentTheme />);
