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

export function isInstalled(){return installed||standalone.matches||navigator.standalone===true;}
export async function requestInstall(button=null) {
  if(isInstalled())return;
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
  opener = button?.closest('.profile')?.querySelector('summary') ?? button ?? document.activeElement;
  if(!help.open)help.showModal();
}
document.addEventListener('click', event => {
  const button=event.target.closest('[data-install-app]');
  if(button)requestInstall(button);
});
help.addEventListener('close', () => {if(opener?.isConnected)opener.focus({ preventScroll: true });});
