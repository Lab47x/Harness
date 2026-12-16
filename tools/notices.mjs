// Extract notices for Go libraries listed in the target-independent go.mod.
import {readFileSync,writeFileSync,readdirSync,existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import path from 'node:path'

const go=(...args)=>execFileSync('go',args,{encoding:'utf8'}).trim()
const modules=JSON.parse(go('mod','edit','-json')).Require
const root=go('env','GOROOT')
const license=[root,path.dirname(root)].map(p=>path.join(p,'LICENSE')).find(p=>existsSync(p))
const notices=['Go '+go('version').split(' ')[2]+'\n\n'+readFileSync(license,'utf8')]
for(const m of modules){
 const local=JSON.parse(go('mod','download','-json',m.Path+'@'+m.Version))
 // Some nested components, including the Windows WebView loader, have
 // different copyrights and terms from their enclosing module.
 const files=readdirSync(local.Dir,{recursive:true})
  .map(name=>name.split(path.sep).join('/'))
  .filter(name=>/(^|\/)(LICEN[CS]E|COPYING|NOTICE|PATENTS)(\.(txt|md))?$/i.test(name))
  .sort()
 if(!files.some(name=>/^(LICEN[CS]E|COPYING)(\.(txt|md))?$/i.test(name)))throw Error('Check license for '+m.Path)
 notices.push([m.Path+' '+m.Version,...files.map(name=>(name.includes('/')||name==='PATENTS'?name+'\n\n':'')+readFileSync(path.join(local.Dir,name),'utf8'))].join('\n\n'))
}
writeFileSync('packaging/GO_NOTICES.txt',notices.join('\n\n------------------\n\n'))
console.log('Included notices for Go and',modules.length,'modules')
