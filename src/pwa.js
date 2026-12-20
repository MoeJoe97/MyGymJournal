import { Capacitor } from '@capacitor/core';

export function setupPwa({ onUpdate } = {}) {
  if (Capacitor.isNativePlatform()) return;

  let deferredInstallPrompt = null;
  let registrationRef = null;
  let refreshing = false;
  const updateBanner = document.createElement('div');
  updateBanner.className = 'pwa-update-banner';
  updateBanner.innerHTML = '<span>A new version is ready</span><button type="button">Update</button>';
  updateBanner.querySelector('button').addEventListener('click', () => {
    const waitingWorker = registrationRef?.waiting;
    if (waitingWorker) waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    else window.location.reload();
  });
  document.body.appendChild(updateBanner);

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
    window.addEventListener('load', async () => {
      try {
        registrationRef = await navigator.serviceWorker.register('./sw.js');
        if (registrationRef.waiting) {
          updateBanner.classList.add('open');
          onUpdate?.();
        }
        registrationRef.addEventListener('updatefound', () => {
          const worker = registrationRef.installing;
          worker?.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              updateBanner.classList.add('open');
              onUpdate?.();
            }
          });
        });
      } catch (error) { console.warn('[pwa] Service worker unavailable:', error); }
    });
  }
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    window.dispatchEvent(new CustomEvent('gymjournal:install-available'));
  });
  window.installGymJournal = async () => {
    if (!deferredInstallPrompt) return false;
    deferredInstallPrompt.prompt();
    const result = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    return result.outcome === 'accepted';
  };
  window.addEventListener('appinstalled', () => { deferredInstallPrompt = null; window.dispatchEvent(new CustomEvent('gymjournal:installed')); });
}
