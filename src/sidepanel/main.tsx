import React from 'react';
import { createRoot } from 'react-dom/client';
import { getInitialTheme } from '../shared/theme';
import App from './App';
import '../styles/globals.css';

getInitialTheme();

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
