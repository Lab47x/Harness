import {readFileSync,writeFileSync,readdirSync,copyFileSync} from 'node:fs'
const names=new Set('code-xml terminal-square image images play layers layers-2 layers-3 sparkle sparkles wand-sparkles brush palette video clapperboard headphones blocks boxes network folder-code folder-kanban folders file-code folder-git-2 folder-open folder folder-plus folder-search files file-text file-plus cloud server bot bot-message-square brain brain-circuit cpu box workflow git-branch git-fork git-pull-request git-merge git-commit-horizontal github gitlab square-pen square-terminal flask-conical shield-check shield lock-keyhole lock key-round plus minus x search panel-left panel-right panel-left-close panel-right-open globe globe-2 earth compass settings settings-2 sliders-horizontal audio-lines mic mic-off clock clock-3 user user-round circle-user-round log-in log-out book-open zap calendar-clock calendar-days sun moon check circle-check circle-alert circle-stop arrow-up arrow-left arrow-right arrow-up-right arrow-down chevrons-up-down chevron-down chevron-up chevron-left chevron-right ellipsis list-start list-filter list tree-pine mountain command bookmark paperclip refresh-cw redo-2 undo-2 copy trash-2 link external-link download upload pause rotate-ccw message-square message-circle lightbulb eye eye-off history save file-diff pencil resize grip-vertical triangle-alert loader-circle square-arrow-out-up-right settings-2 book-open-text keyboard corner-down-left hammer bug test-tubes text-search layout-grid share-2 file-image audio-waveform'.split(' '))
const source=readdirSync('web').filter(f=>f.endsWith('.js')&&f!=='icons.js').map(f=>readFileSync('web/'+f,'utf8')).join('\n')
names.add('rotate-ccw-clock')
const icons={}
for(const f of readdirSync('node_modules/lucide/dist/esm/icons')){
 const key=f.slice(0,-4)
 if(!f.endsWith('.mjs')||!(names.has(key)||source.includes("'"+key+"'")||source.includes('"'+key+'"')))continue
 const nodes=(await import('../node_modules/lucide/dist/esm/icons/'+f)).default
 if(Array.isArray(nodes))icons[key]=nodes.map(([tag,attrs])=>'<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')
}
icons.history=icons['rotate-ccw-clock']
writeFileSync('web/icons.js','// Lucide - ISC license, see THIRD_PARTY.txt\nexport default '+JSON.stringify(icons)+'\n')

for (const x of ['web']) writeFileSync(x+'/THIRD_PARTY.txt',['lucide','@fontsource-variable/inter','@fontsource/newsreader'].map(pkg=>{let name=readdirSync('node_modules/'+pkg).find(f=>/^license/i.test(f));return pkg+'\n'+(name?readFileSync('node_modules/'+pkg+'/'+name,'utf8'):'')}).join('\n'))
console.log('Bundled',Object.keys(icons).length,'icons')
