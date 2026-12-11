import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../ui/style.css';
import { DialogHost } from '../../ui/dialogs';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DialogHost>
      <App />
    </DialogHost>
  </StrictMode>,
);
