import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { isNativePlatform } from './services/nativePush';
import 'bootstrap/dist/css/bootstrap.min.css';   
import './styles/global.css';                    

if (typeof document !== 'undefined') {
    const existing = document.getElementById('confirm-modal-root')
    if (!existing) {
        const root = document.createElement('div')
        root.id = 'confirm-modal-root'
        document.body.appendChild(root)
    }
}

if (typeof window !== 'undefined') {
    window.history.scrollRestoration = 'manual'
}

if (typeof document !== 'undefined' && isNativePlatform()) {
    document.documentElement.classList.add('native-app')
}

// Surface uncaught errors instead of leaving a blank white page on mobile.
if (typeof window !== 'undefined') {
    const showFallback = (message?: string) => {
        try {
            const root = document.getElementById('root')
            if (root && root.childElementCount === 0) {
                root.innerHTML = `<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:2rem;text-align:center;color:#fff;font-family:sans-serif;background:#050505;"><div><h2>Something went wrong</h2><p style="opacity:.7;margin:1rem 0;">${message || 'An unexpected error occurred.'}</p><button onclick="window.location.reload()" style="padding:.6rem 1.2rem;border-radius:8px;border:1px solid #68ffae;background:rgba(104,255,174,.15);color:#68ffae;cursor:pointer;">Reload page</button></div></div>`
            }
        } catch {
            // ignore
        }
    }
    window.addEventListener('error', (e) => {
        console.error('[global error]', e.error || e.message)
        showFallback(e.message)
    })
    window.addEventListener('unhandledrejection', (e) => {
        console.error('[unhandled rejection]', e.reason)
        showFallback(e.reason?.message || String(e.reason))
    })
}

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>
);