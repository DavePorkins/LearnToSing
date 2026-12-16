import { defaultMicOptions } from '../audio/micOptions'
import type { MicOptions } from '../audio/micOptions'
import type { Notation } from '../audio/pitchMath'
import type { Timbre } from '../audio/synth'
import type { Language } from '../i18n'
import type { VolumeMode } from '../curriculum/catalog'
import { mergeDailyProgress } from './progress'
import type { DailyProgress } from './progress'

export type Palette = 'berry' | 'sky' | 'peach' | 'mint'
export type ColorMode = 'light' | 'dark'

export interface Clip {
  id: string
  createdAt: number
  durationMs: number
  mimeType: string
  label: string
  targetMidi: number
  source: 'recording' | 'ring5s'
  blob: Blob
}

export interface UserSettings {
  language: Language
  notation: Notation
  targetMidi: number
  palette: Palette
  colorMode: ColorMode
  referenceVolume: number
  timbre: Timbre
  volumeMode: VolumeMode
  mic: MicOptions
}

export const defaultSettings: UserSettings = {
  language: 'de',
  notation: 'international',
  targetMidi: 57,
  palette: 'berry',
  colorMode: 'light',
  referenceVolume: 0.55,
  timbre: 'warmPiano',
  volumeMode: 'apartment',
  mic: { ...defaultMicOptions },
}

function resultOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export class ClipRepository {
  private database?: Promise<IDBDatabase>

  private open() {
    this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('learn-to-sing', 2)
      request.onupgradeneeded = ({ oldVersion }) => {
        if (oldVersion < 1) {
          request.result.createObjectStore('clips', { keyPath: 'id' })
          request.result.createObjectStore('settings')
        }
        request.result.createObjectStore('progress', { keyPath: 'day' })
      }
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          db.close()
          this.database = undefined
        }
        resolve(db)
      }
    }).catch(error => {
      this.database = undefined
      throw error
    })
    return this.database
  }

  private async write(store: 'clips' | 'settings' | 'progress', action: (store: IDBObjectStore) => void) {
    const db = await this.open()
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('Storage write aborted'))
      action(tx.objectStore(store))
    })
  }

  async listClips(): Promise<Clip[]> {
    const db = await this.open()
    const clips: Clip[] = await resultOf(db.transaction('clips').objectStore('clips').getAll())
    return clips.sort((a, b) => b.createdAt - a.createdAt)
  }

  saveClip(clip: Clip) {
    return this.write('clips', store => { store.put(clip) })
  }

  deleteClip(id: string) {
    return this.write('clips', store => { store.delete(id) })
  }

  async loadSettings(): Promise<UserSettings> {
    const db = await this.open()
    type SavedSettings = Omit<Partial<UserSettings>, 'timbre' | 'mic'> & {
      timbre?: Timbre | 'drone' | 'epiano'
      mic?: Partial<MicOptions> & { speakerAecMode?: boolean }
    }
    const saved: SavedSettings | undefined =
      await resultOf(db.transaction('settings').objectStore('settings').get('user'))
    const { speakerAecMode, ...mic } = saved?.mic ?? {}
    const timbre = saved?.timbre
    return {
      ...defaultSettings,
      ...saved,
      timbre: !timbre || timbre === 'drone' || timbre === 'epiano' ? defaultSettings.timbre : timbre,
      mic: { ...defaultSettings.mic, ...mic, referenceFilter: mic.referenceFilter ?? (speakerAecMode ? 'aec' : 'nlms') },
    }
  }

  saveSettings(settings: UserSettings) {
    return this.write('settings', store => { store.put(settings, 'user') })
  }

  async listProgress(): Promise<DailyProgress[]> {
    const db = await this.open()
    const days: DailyProgress[] = await resultOf(db.transaction('progress').objectStore('progress').getAll())
    return days.reverse()
  }

  saveProgress(days: DailyProgress[]) {
    return this.write('progress', store => {
      for (const delta of days) {
        const request = store.get(delta.day)
        request.onsuccess = () => store.put(mergeDailyProgress(request.result, delta))
      }
    })
  }

  async exportMetadata(): Promise<Blob> {
    const [clips, settings] = await Promise.all([this.listClips(), this.loadSettings()])
    const metadata = clips.map(({ blob, ...clip }) => ({ ...clip, sizeBytes: blob.size }))
    return new Blob([JSON.stringify({ version: 1, settings, clips: metadata }, null, 2)], { type: 'application/json' })
  }
}
