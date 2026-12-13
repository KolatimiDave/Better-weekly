const help = document.getElementById('install-help');
const standalone = window.matchMedia('(display-mode: standalone)');
let promptOffer = null;
let installed = false;
let opener = null;

function updateVisibility() {
  document.documentElement.toggleAttribute('data-installed',
    installed || standalone.matches || navigator.standalone === true);
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  promptOffer = event;
});

window.addEventListener('appinstalled', () => {
  installed = true;
  promptOffer = null;
  updateVisibility();
});

standalone.addEventListener('change', updateVisibility);
updateVisibility();

document.addEventListener('click', async event => {
  const button = event.target.closest('[data-install-app]');
  if (!button) return;
  if (promptOffer) {
    const offer = promptOffer;
    promptOffer = null;
    try {
      await offer.prompt();
      return;
    } catch {
      // A deferred prompt can expire. Browser-menu instructions are still available.
    }
  }
  opener = button.closest('.profile')?.querySelector('summary') ?? button;
  help.showModal();
});

help.addEventListener('close', () => opener?.focus({ preventScroll: true }));
