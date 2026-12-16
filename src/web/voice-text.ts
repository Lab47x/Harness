type Vocabulary = {
  readonly dictionary: string
  readonly snippets: string
}

export type SpeechSettings = {
  readonly config: Vocabulary & {
    readonly cleanup: 'verbatim' | 'light' | 'smart'
    readonly literal?: boolean
  }
  readonly project: Vocabulary
}

export type SpeechContext = {
  readonly creative?: boolean
  readonly prior?: string
}

// Apply substitutions once, longest phrase first. Project entries override
// personal ones and a snippet cannot invoke another snippet.
function lexicon(...lists: string[]): Map<string, string> {
  const entries = new Map<string, string>()
  for (const list of lists) {
    for (const line of list.split('\n')) {
      const [spoken = '', ...values] = line.trim().split('=>')
      const key = spoken.trim().toLowerCase()
      if (!key) continue
      const value = values.join('=>').trim() || spoken.trim()
      entries.set(key, value.replaceAll('\\n', '\n'))
    }
  }
  return entries
}

type Replacements = Readonly<Record<string, string>>

const regions: Readonly<Record<string, Replacements>> = {
  'en-GB': {'color': 'colour', 'colors': 'colours', 'favorite': 'favourite', 'center': 'centre', 'organize': 'organise', 'behavior': 'behaviour'},
  'en-US': {'colour': 'color', 'colours': 'colors', 'favourite': 'favorite', 'centre': 'center', 'organise': 'organize', 'behaviour': 'behavior'}
}

const languages: Readonly<Record<string, Replacements>> = {
  en: {'comma': ',', 'full stop': '.', 'question mark': '?', 'exclamation mark': '!', 'new line': '\n', 'new paragraph': '\n\n', 'open parenthesis': '(', 'close parenthesis': ')', 'forward slash': '/', 'underscore': '_', 'colon': ':', 'semicolon': ';'},
  fr: {'virgule': ',', 'point d’interrogation': '?', "point d'interrogation": '?', 'point d’exclamation': '!', 'nouvelle ligne': '\n', 'nouveau paragraphe': '\n\n'},
  es: {'coma': ',', 'punto final': '.', 'signo de interrogación': '?', 'signo de exclamación': '!', 'nueva línea': '\n', 'nuevo párrafo': '\n\n'},
  de: {'komma': ',', 'fragezeichen': '?', 'ausrufezeichen': '!', 'neue zeile': '\n', 'neuer absatz': '\n\n'},
  ar: {'فاصلة': '،', 'نقطة': '.', 'علامة استفهام': '؟', 'علامة تعجب': '!', 'سطر جديد': '\n', 'فقرة جديدة': '\n\n'},
  pt: {'vírgula': ',', 'ponto final': '.', 'ponto de interrogação': '?', 'ponto de exclamação': '!', 'nova linha': '\n'},
  it: {'virgola': ',', 'punto interrogativo': '?', 'punto esclamativo': '!', 'nuova riga': '\n'},
  hi: {'अल्पविराम': ',', 'पूर्ण विराम': '।', 'प्रश्न चिह्न': '?', 'नई पंक्ति': '\n'}
}

const numNames = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const numbers = new Map(numNames.map((name, i) => [name, i]))
for (const [i, tens] of ['twenty', 'thirty', 'forty', 'fifty'].entries()) {
  for (const [n, unit] of numNames.slice(0, 10).entries()) {
    numbers.set(n ? tens + ' ' + unit : tens, 20 + i * 10 + n)
  }
}
const numPattern = String.raw`(?:\d{1,2}|` + [...numbers.keys()]
  .sort((a, b) => b.length - a.length)
  .map(v => v.replace(' ', '[ -]'))
  .join('|') + ')'
const position = new RegExp(String.raw`\b(at|around|from|near|after|timestamp|playhead)\s+(${numPattern})\s+minutes?\s+(?:and\s+)?(${numPattern})(?:\s+seconds?)?\b(?![ -]\w+\s+seconds?\b)`, 'gi')

function parseNumber(value: string): number | undefined {
  return /^\d+$/.test(value) ? Number(value) : numbers.get(value.toLowerCase().replace('-', ' '))
}

function timecodes(text: string): string {
  return text.replace(position, (phrase, anchor: string, m: string, s: string) => {
    const minutes = parseNumber(m)
    const seconds = parseNumber(s)
    if (minutes === undefined || seconds === undefined || seconds > 59) return phrase
    return anchor + ' ' + [minutes, seconds].map(n => String(n).padStart(2, '0')).join(':')
  })
}

const corrections: Replacements = {
  en: 'scratch that|i mean',
  es: 'quise decir|mejor dicho',
  fr: 'je veux dire|plutôt',
  de: 'ich meine',
  ar: 'أقصد|بل أقصد',
  pt: 'quero dizer',
  it: 'volevo dire'
}
const negations = new Set('no not never without nor neither non pas rien jamais kein nicht ohne nie لا لم لن ليس ما nunca sem não sin jamás nessuno'.split(' '))

function selfCorrect(text: string, lang: string): string {
  const phrase = corrections[lang]
  if (!phrase) return text
  // Only replace the immediately preceding word on an explicit cue.
  const re = new RegExp(String.raw`(?<![\p{L}\p{M}\p{N}'’-])([\p{L}\p{M}]+)[,،–—-]?\s+(?:${phrase})[,،–—-]?\s+([\p{L}\p{M}]+)(?![\p{L}\p{M}\p{N}'’-])`, 'giu')
  return text.replace(re, (all, old: string, next: string) =>
    negations.has(old.toLowerCase()) || negations.has(next.toLowerCase()) ? all : next
  )
}

function rememberIdentifiers(entries: Map<string, string>, prior: string): void {
  // Match exact casing from the same field without sending its text to a model.
  for (const [word] of prior.slice(-4096).matchAll(/\b[A-Za-z][A-Za-z0-9]{2,48}\b/g)) {
    if (!/[a-z][A-Z]|^[A-Z]{2,}/.test(word)) continue
    const key = word.toLowerCase()
    if (!entries.has(key)) entries.set(key, word)
  }
}

const protectedText = /("[^"\n]*"|“[^”\n]*”|«[^»\n]*»|‘[^’\n]*’|(?<!\p{L})'[^'\n]*'(?!\p{L})|`[^`]*`|(?<!\S)\S*[\\/_@]\S*|\b\w+\.\w+\S*)/gu

export function cleanSpeech(
  raw: string,
  {config, project}: SpeechSettings,
  language: string,
  {creative = false, prior = ''}: SpeechContext = {}
): string {
  const smart = config.cleanup === 'smart'
  const lang = language === 'auto'
    ? (/\p{Script=Arabic}/u.test(raw) ? 'ar' : 'en')
    : language.split('-')[0] ?? language
  const region = regions[language]
  const entries = lexicon(config.dictionary, config.snippets, project.dictionary, project.snippets)
  if (smart) rememberIdentifiers(entries, prior)
  if (!config.literal && (smart || language.startsWith('en'))) {
    for (const [key, value] of Object.entries(languages[lang] ?? {})) {
      if (!entries.has(key)) entries.set(key, value)
    }
  }

  const phrases = [...entries.keys()].sort((a, b) => b.length - a.length)
  const regex = phrases.length ? new RegExp(
    '(?<![\\p{L}\\p{M}\\p{N}_./-])(' +
    phrases.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') +
    ')(?![\\p{L}\\p{M}\\p{N}_/-])', 'giu'
  ) : null
  const text = raw.split(protectedText).map((part, i) => {
    if (i % 2) return part
    if (smart && !config.literal) {
      if (creative) part = timecodes(part)
      part = selfCorrect(part, lang)
    }
    if (config.cleanup !== 'verbatim') {
      if (lang === 'en') part = part.replace(/(^|\s)(?:u+m+|u+h+|erm+|hmm+),?\s+/gi, '$1')
      if (!config.literal && region) {
        part = part.replace(/(?<!-)\b[a-z]+\b(?!-)/g, word => entries.has(word) ? word : region[word] || word)
      }
    }
    if (regex) part = part.replace(regex, key => entries.get(key.toLowerCase()) ?? key)
    if (config.cleanup === 'verbatim') return part
    part = part.replace(/ +([.,!?:;،؟])/g, '$1').replace(/ *\n */g, '\n')
    if (smart && !config.literal) {
      part = part.replace(/ *([/_]) */g, '$1').replace(/\( +/g, '(').replace(/ +\)/g, ')')
    }
    return part
  }).join('')

  if (config.cleanup === 'verbatim') return text
  const cleaned = text.trim()
  if (!cleaned) return raw
  if (config.literal || !/\p{L}$/u.test(cleaned) || /(?:(?<!\S)\S*[\\/_@]\S*|\b\w+[.-]\w+)$/.test(cleaned)) return cleaned
  return cleaned + (['zh', 'ja'].includes(lang) ? '。' : lang === 'hi' ? '।' : '.')
}
