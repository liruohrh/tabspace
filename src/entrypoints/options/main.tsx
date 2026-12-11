import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../ui/style.css';
import { DialogHost } from '../../ui/dialogs';
import { Options } from './Options';

document.documentElement.style.overflow = 'auto';
document.body.style.overflow = 'auto';
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DialogHost>
      <Options />
    </DialogHost>
  </StrictMode>,
);
