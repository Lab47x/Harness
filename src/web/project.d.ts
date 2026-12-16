import type {DesktopSettings} from './transport.js'

export interface Project {
  id: string
  name: string
  kind: 'coding' | 'creative'
  repos: string[] | null
  sources: string[] | null
  skills: string[] | null
  instructions: string
  noMemory: boolean
}
export type ProjectDraft = Omit<Project, 'id'> & {id?: string}
export type Screen = Project['kind'] | 'reviews' | 'automation' | 'skills' | 'logins' | 'voice' | 'models'
export interface Workspace {
  project: Project | null
  projects: Project[]
  go(to: Screen, keep?: boolean): Promise<void>
  showProject(kind?: Project['kind'], old?: Project | null, next?: Screen): void
  account: DesktopSettings
  reload(): Promise<void>
  saveProject(p: ProjectDraft): Promise<Project>
}
export type Composer = (label: string, onSend: (prompt: string) => void | Promise<void>) => HTMLElement
declare global {
  interface Window {
    currentProject?: Project | null
    webkitAudioContext?: typeof AudioContext
    runtime?: {EventsOn?(name: 'harness:creative-started', callback: (id: string) => void): (() => void) | undefined}
  }
  interface WindowEventMap {
    'harness-schedule': CustomEvent<{projectId: string; prompt: string}>
  }
}
