import assert from 'node:assert/strict'
import test from 'node:test'
import {cleanSpeech, type SpeechContext, type SpeechSettings} from '#web/voice-text'

function clean(
 text: string, language = 'en-GB', context: SpeechContext = {},
 config: Partial<SpeechSettings['config']> = {}, project: Partial<SpeechSettings['project']> = {}
) {
 const empty={dictionary:'',snippets:''}
 return cleanSpeech(text,{config:{...empty,cleanup:'smart',...config},project:{...empty,...project}},language,context)
}

test('spoken playhead cues only in Creative, with valid seconds and intact numbers',()=>{
 const raw='Around one minute twenty, change the music'
 assert.equal(clean(raw,'auto',{creative:true}),'Around 01:20, change the music.')
 assert.equal(clean(raw),raw+'.')
 assert.equal(clean('After 2 minutes and forty-five seconds, stop','en',{creative:true}),'After 02:45, stop.')
 assert.equal(clean('at 3 minutes 69 seconds','en',{creative:true}),'at 3 minutes 69 seconds.')
 assert.equal(clean('at 1 minute 10','en',{creative:true},{literal:true}),'at 1 minute 10')
})
test('explicit corrections and multilingual punctuation preserve negatives and numbers',()=>{
 assert.equal(clean('Um, change blue, scratch that, green'),'change green.')
 assert.equal(clean('Not, I mean now'),'Not, I mean now.')
 assert.equal(clean('Use 25, I mean 30'),'Use 25, I mean 30')
 assert.equal(clean('rojo, mejor dicho verde coma gracias','es'),'verde, gracias.')
 assert.equal(clean('أحمر، أقصد أزرق فاصلة شكراً','ar'),'أزرق، شكراً')
 assert.equal(clean('Bonjour virgule Marie point d’interrogation','fr'),'Bonjour, Marie?')
 assert.equal(clean('Stop neue Zeile Weiter','de'),'Stop\nWeiter.')
 assert.equal(clean('um, blue, scratch that, green','en',{}, {cleanup:'verbatim'}),'um, blue, scratch that, green')
})
test('preserve quoted code and exact path spelling, reuse casing from this field only',()=>{
 const code='Use "color , color" and `foo_bar()` in branch/fix-color'
 assert.equal(clean(code),code)
 assert.equal(clean('color comma use github in src/color.js','en-GB',{prior:'GitHub'}),'colour, use GitHub in src/color.js')
 assert.equal(clean('github'),'github.')
 assert.equal(clean('type script and foo underscore bar','en',{}, {dictionary:'type script => TypeScript'}),'TypeScript and foo_bar')
 assert.equal(clean('Use foo slash bar','en',{}, {literal:true}),'Use foo slash bar')
})
test('project vocabulary wins and snippets never recursively expand',()=>{
 assert.equal(clean('project id','en',{}, {dictionary:'project id => first'}, {dictionary:'project id => second',snippets:'second => third'}),'second.')
 assert.equal(clean('Team new paragraph sign off','en',{}, {snippets:'sign off => Thanks,\\nAlex'}),'Team\n\nThanks,\nAlex.')
})
test('light cleanup honours regional spelling and explicit vocabulary without contextual edits',()=>{
 const config={cleanup:'light',dictionary:'color => Color'} satisfies Partial<SpeechSettings['config']>
 assert.equal(clean('Um, color comma center at one minute twenty','en-GB',{creative:true},config),'Color, centre at one minute twenty.')
 assert.equal(clean('organise the centre','en-US',{},config),'organize the center.')
})
test('automatic Arabic punctuation and language-specific sentence endings',()=>{
 assert.equal(clean('مرحبا فاصلة كيف حالك علامة استفهام','auto'),'مرحبا، كيف حالك؟')
 assert.equal(clean('नमस्ते भारत','hi'),'नमस्ते भारत।')
 assert.equal(clean('こんにちは','ja'),'こんにちは。')
 assert.equal(clean('Hallo comma wereld','nl'),'Hallo comma wereld.')
})
