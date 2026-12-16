// Extract notices for Go libraries listed in the target-independent go.mod.
import {readFileSync,writeFileSync,readdirSync,existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import path from 'node:path'

import {record, stringField} from './fixture-data.mts'

const go=(...args: string[])=>execFileSync('go',args,{encoding:'utf8'}).trim()
const modules=record(JSON.parse(go('mod','edit','-json'))).Require
if (!Array.isArray(modules)) throw Error('Expected go.mod requirements')
const root=go('env','GOROOT')
const license=[root,path.dirname(root)].map(p=>path.join(p,'LICENSE')).find(p=>existsSync(p))
if(!license)throw Error('Go toolchain licence not found')
const notices=['Go '+go('version').split(' ')[2]+'\n\n'+readFileSync(license,'utf8')]
for(const requirement of modules){
 const module=record(requirement)
 const name=stringField(module.Path), version=stringField(module.Version)
 const local=record(JSON.parse(go('mod','download','-json',name+'@'+version)))
 const dir=stringField(local.Dir)
 // Some nested components, including the Windows WebView loader, have
 // different copyrights and terms from their enclosing module.
 const files=readdirSync(dir,{recursive:true,encoding:'utf8'})
  .map(name=>name.split(path.sep).join('/'))
  .filter(name=>/(^|\/)(LICEN[CS]E|COPYING|NOTICE|PATENTS)(\.(txt|md))?$/i.test(name))
  .sort()
 if(!files.some(name=>/^(LICEN[CS]E|COPYING)(\.(txt|md))?$/i.test(name)))throw Error('Check license for '+name)
 notices.push([name+' '+version,...files.map(name=>(name.includes('/')||name==='PATENTS'?name+'\n\n':'')+readFileSync(path.join(dir,name),'utf8'))].join('\n\n'))
}
writeFileSync('packaging/GO_NOTICES.txt',notices.join('\n\n------------------\n\n'))
console.log('Included notices for Go and',modules.length,'modules')
