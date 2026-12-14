import { Code2 } from 'lucide-react';
import { createRoot } from 'react-dom/client';
import { StarBlocksEditor } from './editor/editor';

const REPO_URL = 'https://github.com/ZakKrevitt/starblocks';

createRoot(document.getElementById('root')!).render(
  <StarBlocksEditor
    syncDocumentTheme
    headerActions={
      <a
        className="action help updates"
        href={REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="View public GitHub repo"
        title="View public GitHub repo"
      >
        <Code2 size={18} />
        <span>GitHub</span>
      </a>
    }
  />,
);
