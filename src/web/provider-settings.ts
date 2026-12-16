import {api, record, rows, flag, numeric, stringValue, strings} from './transport.js'

export const roles=['orchestrator','thread','reviewer'] as const
export type Role = typeof roles[number]
type Choice = {model?:string; effort?:string; rank?:number; disabled?:boolean; supported?:string[]}
export type Provider = {
 id?:string; name:string; kind:string; url?:string; key?:string
 hasKey?:boolean; enabled?:boolean; available?:boolean; used?:number; maxRequests?:number
 roles:Record<Role,Choice>
}
export function roleKey(key: string|undefined):Role {
 if(key==='orchestrator'||key==='thread'||key==='reviewer')return key
 throw Error('Choose a valid provider role')
}
function decodeProvider(p: Record<string,unknown>): Provider {
 const choices=record(p.roles??{})
 const choice=(role: Role):Choice=>{
  // Go skips roles that were never assigned to this provider.
  if(choices[role]===undefined)return {disabled:true}
  const c=record(choices[role])
  return {model:stringValue(c.model),effort:stringValue(c.effort),disabled:flag(c.disabled),rank:numeric(c.rank),supported:strings(c.supported)}
 }
 return {
  id:stringValue(p.id),kind:stringValue(p.kind),name:stringValue(p.name),url:stringValue(p.url),enabled:flag(p.enabled),
  available:flag(p.available),hasKey:flag(p.hasKey),maxRequests:numeric(p.maxRequests),used:numeric(p.used),
  roles:{orchestrator:choice('orchestrator'),thread:choice('thread'),reviewer:choice('reviewer')}
 }
}
export async function providerSettings(projectId: string){
 const data=record(await api(`/api/providers?projectId=${encodeURIComponent(projectId)}`))
 if(data.projectId!==projectId)throw Error('Unexpected provider settings project. Refresh to try again.')
 return {projectId,parallelism:numeric(data.parallelism),localOnly:flag(data.localOnly),
  providers:rows(data.providers,decodeProvider),history:strings(data.history)}
}

// Match reserveProvider in provider.go, including its stable tie break and
// the original position of unranked providers before filtering.
export function firstProvider(settings: {providers:Provider[],localOnly:boolean}|null, role:Role){
 if(!settings)return
 let best:Provider|undefined,rank=Infinity
 for(const [index,p] of settings.providers.entries()){
  const choice=p.roles[role]
  if(!p.enabled||choice.disabled||(settings.localOnly&&p.kind!=='local'))continue
  const candidate=choice.rank||index+1
  if(candidate<rank){rank=candidate;best=p}
 }
 return best
}
