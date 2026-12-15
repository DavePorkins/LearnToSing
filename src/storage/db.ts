import { defaultMicOptions } from '../audio/micOptions'
import type { MicOptions } from '../audio/micOptions'
import type { Notation } from '../audio/pitchMath'
import type { Timbre } from '../audio/synth'
import type { Language } from '../i18n'
import type { VolumeMode } from '../curriculum/catalog'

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
  octaveFlexible: boolean
  mode: 'listen' | 'drone'
  referenceVolume: number
  timbre: Timbre
  volumeMode: VolumeMode
  mic: MicOptions
}

export const defaultSettings: UserSettings = {
  language: 'de',
  notation: 'international',
  targetMidi: 57,
  octaveFlexible: true,
  mode: 'listen',
  referenceVolume: 0.55,
  timbre: 'drone',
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
      const request = indexedDB.open('learn-to-sing', 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore('clips', { keyPath: 'id' })
        request.result.createObjectStore('settings')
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

  private async write(store: 'clips' | 'settings', action: (store: IDBObjectStore) => void) {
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
    const saved: Partial<UserSettings> | undefined =
      await resultOf(db.transaction('settings').objectStore('settings').get('user'))
    return { ...defaultSettings, ...saved, mic: { ...defaultSettings.mic, ...saved?.mic } }
  }

  saveSettings(settings: UserSettings) {
    return this.write('settings', store => { store.put(settings, 'user') })
  }

  async exportMetadata(): Promise<Blob> {
    const [clips, settings] = await Promise.all([this.listClips(), this.loadSettings()])
    const metadata = clips.map(({ blob, ...clip }) => ({ ...clip, sizeBytes: blob.size }))
    return new Blob([JSON.stringify({ version: 1, settings, clips: metadata }, null, 2)], { type: 'application/json' })
  }
}
