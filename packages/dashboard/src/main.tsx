import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

const radice = document.getElementById('root');
if (radice === null) {
  throw new Error('Elemento #root non trovato');
}

createRoot(radice).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
