import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/oxanium/latin-400.css';
import '@fontsource/oxanium/latin-600.css';
import '@fontsource/oxanium/latin-700.css';
import '@fontsource/oxanium/latin-800.css';
import './index.css';
import './styles/feel.css';
import './styles/encounters.css';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
