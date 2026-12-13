const dialog=document.getElementById('confirm-action');
export function confirmAction({title,description,label='Confirm',danger=true}){
  const opener=document.activeElement;
  dialog.querySelector('h2').textContent=title;
  dialog.querySelector('p').textContent=description;
  const button=dialog.querySelector('[value=confirm]');
  button.textContent=label;button.classList.toggle('destructive',danger);
  dialog.returnValue='cancel';
  return new Promise(resolve=>{
    dialog.addEventListener('close',()=>{opener?.focus?.({preventScroll:true});resolve(dialog.returnValue==='confirm');},{once:true});
    dialog.showModal();dialog.querySelector('[value=cancel]').focus();
  });
}
