import {defineConfig} from 'vite';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
export default defineConfig({plugins:[{
  name:'version-service-worker',
  async writeBundle(options,bundle){
    const file=resolve(options.dir??'dist','sw.js');
    const source=await readFile(file,'utf8');
    const hash=createHash('sha256').update(source).update(Object.keys(bundle).sort().join('|')).digest('hex').slice(0,16);
    await writeFile(file,source.replace("'__BUILD_VERSION__'","'build-"+hash+"'"));
  }
}]});
