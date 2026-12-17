import {defineConfig} from 'vite';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {deferAppStyles} from './scripts/defer-app-styles.mjs';
export default defineConfig({build:{rolldownOptions:{input:{app:resolve('index.html'),authConfirm:resolve('auth/confirm/index.html')}}},plugins:[{
  name:'version-service-worker',
  async writeBundle(options,bundle){
    const entry=resolve(options.dir??'dist','index.html');
    const html=deferAppStyles(await readFile(entry,'utf8'));
    await writeFile(entry,html);
    const file=resolve(options.dir??'dist','sw.js');
    const source=await readFile(file,'utf8');
    const digest=createHash('sha256').update(source).update(html);
    for(const name of Object.keys(bundle).sort()){const item=bundle[name];digest.update(name).update(item.type==='chunk'?item.code:item.source);}
    for(const name of ['manifest.webmanifest','app-icon-192.png','app-icon-512.png'])digest.update(await readFile(resolve(options.dir??'dist',name)));
    const hash=digest.digest('hex').slice(0,16);
    await writeFile(file,source.replace("'__BUILD_VERSION__'","'build-"+hash+"'"));
  }
}]});
