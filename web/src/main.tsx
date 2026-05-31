import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <div className="p-8 text-xl">HR Travel — scaffold</div>
    </StrictMode>,
  );
}
