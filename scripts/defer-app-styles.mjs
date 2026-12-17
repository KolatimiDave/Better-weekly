// Make only the root app's generated stylesheet non-render-blocking. The
// launch UI is already styled inline; full app views wait for these styles.
export function deferAppStyles(html){
  let count=0;
  const output=html.replace(/<link\b[^>]*\brel=["']stylesheet["'][^>]*>/gi,tag=>{
    if(!/\bhref=["']\/assets\/[^"']+\.css["']/.test(tag))return tag;
    count++;
    return tag.replace(/>$/,' media="print" data-app-style onload="this.media=\'all\'" onerror="this.dataset.failed=\'true\'">')+'<noscript>'+tag+'</noscript>';
  });
  if(count===0)throw new Error('Generated app stylesheet not found; cannot verify nonblocking startup.');
  return output;
}
