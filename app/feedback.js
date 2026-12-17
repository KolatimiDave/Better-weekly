// Feedback follows the action, even when refreshing replaces the form DOM.
const formKey=form=>[form.dataset.form,...[...form.querySelectorAll('input[type=hidden]')].filter(x=>x.name!=='revision').map(x=>x.name+'='+x.value)].join('|');
const titleOf=panel=>panel?.querySelector('h2,h1')?.textContent?.trim()??'';
export function feedbackAnchor(element){
  const form=element?.closest('form[data-form]');
  const panel=element?.closest('.panel,.focus-card');
  return {form:form?formKey(form):null,panel:titleOf(panel),action:element?.dataset.action??null};
}
export function createFeedback(root,node){
  let target=null,value='',failed=false,severity='success',timeout;
  function detach(){document.body.append(node);}
  function place(){
    if(!value)return;
    let anchor=null;
    if(target?.form)anchor=[...root.querySelectorAll('form[data-form]')].find(f=>formKey(f)===target.form);
    if(!anchor&&target?.panel)anchor=[...root.querySelectorAll('.panel,.focus-card')].find(p=>titleOf(p)===target.panel);
    // Refreshing a view can close its composer. Never hide feedback inside a
    // collapsed disclosure; use the visible floating status instead.
    if(anchor?.closest('details:not([open])'))anchor=null;
    node.className=(anchor?'feedback-inline':'feedback-floating')+' '+severity;
    if(anchor)anchor.append(node);else detach();
  }
  function show(text='',error=false,tone=null){
    clearTimeout(timeout);
    value=text;failed=error;severity=error?'error':tone??'success';node.setAttribute('role',error?'alert':'status');node.setAttribute('aria-live',error?'assertive':'polite');
    node.replaceChildren();
    if(!text){detach();node.className='';target=null;return;}
    const mark=document.createElement('span');mark.className='feedback-mark';mark.setAttribute('aria-hidden','true');mark.textContent=error?'!':severity==='pending'?'…':severity==='warning'?'!':'✓';
    const label=document.createElement('span');label.className='feedback-text';label.textContent=text;
    const close=document.createElement('button');close.type='button';close.className='feedback-close';close.setAttribute('aria-label','Dismiss message');close.textContent='×';
    close.addEventListener('click',()=>show(''));
    node.append(mark,label,close);place();
    if(!error&&!node.classList.contains('feedback-inline'))timeout=setTimeout(()=>show(''),6500);
    if(node.classList.contains('feedback-inline')){
      const rect=node.getBoundingClientRect();
      const nav=root.querySelector('.sidebar')?.getBoundingClientRect();
      const bottom=nav&&nav.top>0?nav.top:innerHeight;
      if(rect.bottom>bottom-12||rect.top<0)node.scrollIntoView({block:'center',behavior:'instant'});
    }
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
