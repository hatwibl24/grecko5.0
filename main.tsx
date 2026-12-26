import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { PayPalScriptProvider } from "@paypal/react-paypal-js";
import { AuthProvider } from './contexts/AuthContext';
import { ToastProvider } from './contexts/ToastContext';
import { PAYPAL_CLIENT_ID } from './lib/paypal';
import { ErrorBoundary } from './components/ErrorBoundary';

const crashScreen = (
  <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center gap-4 p-6 text-center">
    <p className="text-lg font-semibold">Grecko ran into a problem.</p>
    <button onClick={() => window.location.reload()} className="px-6 py-3 rounded-xl bg-blue-600 font-semibold">Reload</button>
  </div>
);

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);

// Global PayPal Configuration (UPDATED WITH NEW LIVE ID)
const initialOptions = {
    "clientId": PAYPAL_CLIENT_ID,
    "currency": "USD",
    "intent": "capture",
};

root.render(
  <React.StrictMode>
    <ErrorBoundary fallback={crashScreen}>
      <AuthProvider>
        <ToastProvider>
          {/* The provider now uses your verified new account ID */}
          <PayPalScriptProvider options={initialOptions}>
            <App />
          </PayPalScriptProvider>
        </ToastProvider>
      </AuthProvider>
    </ErrorBoundary>
  </React.StrictMode>
);

// Register Service Worker for PWA
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then((registration) => {
        console.log('[Grecko] PWA ready');
        // Browsers can keep an old sw.js for a long time, so ask for the latest one on each visit.
        return registration.update();
      })
      .catch((err) => console.log('[Grecko] SW failed:', err));
  });
}
