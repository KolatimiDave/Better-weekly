// Feedback follows the action, even when refreshing replaces the form DOM.
const formKey=form=>[form.dataset.form,...[...form.querySelectorAll('input[type=hidden]')].filter(x=>x.name!=='revision').map(x=>x.name+'='+x.value)].join('|');
const titleOf=panel=>panel?.querySelector('h2,h1')?.textContent?.trim()??'';
export function feedbackAnchor(element){
  const form=element?.closest('form[data-form]');
  const panel=element?.closest('.panel,.focus-card');
  return {form:form?formKey(form):null,panel:titleOf(panel),action:element?.dataset.action??null};
}
export function createFeedback(root,node){
  let target=null,value='',severity='success',timeout,dismissTimeout;
  function detach(){document.body.append(node);}
  function place(){if(!value)return;detach();node.className='feedback-floating '+severity;}
  function show(text='',error=false,tone=null){
    clearTimeout(timeout);clearTimeout(dismissTimeout);value=text;severity=error?'error':tone??'success';
    node.setAttribute('role',error?'alert':'status');node.setAttribute('aria-live',error?'assertive':'polite');node.replaceChildren();
    if(!text){detach();node.className='';target=null;return;}
    const mark=document.createElement('span');mark.className='feedback-mark';mark.setAttribute('aria-hidden','true');mark.textContent=error?'!':severity==='pending'?'…':severity==='warning'?'!':'✓';
    const label=document.createElement('span');label.className='feedback-text';label.textContent=text;
    const close=document.createElement('button');close.type='button';close.className='feedback-close';close.setAttribute('aria-label','Dismiss message');close.textContent='×';close.addEventListener('click',()=>show(''));
    node.append(mark,label,close);place();
    timeout=setTimeout(()=>{node.classList.add('is-leaving');dismissTimeout=setTimeout(()=>show(''),190);},3000);
  }
  return {show,detach,place,begin(element){show('');target=feedbackAnchor(element);}};
}

export function disclosureKeys(root){
  const entries=[...root.querySelectorAll('details:not(.profile):not(.workspace-picker)')];
  return entries.map((el,index)=>{
    const form=el.querySelector('form[data-form]');
    const summary=el.querySelector('summary')?.textContent?.trim()??'';
    return {el,key:el.id||((form?formKey(form):summary)+'|'+titleOf(el.closest('.panel'))),index};
  });
}
export function captureDisclosures(root){return new Set(disclosureKeys(root).map(x=>x.el.open?x.key:'closed:'+x.key));}
export function restoreDisclosures(root,keys){for(const {el,key} of disclosureKeys(root))if(keys.has(key))el.open=true;else if(keys.has('closed:'+key))el.open=false;}
