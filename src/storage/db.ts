import { defaultMicOptions } from '../audio/micOptions'
import type { MicOptions } from '../audio/micOptions'
import { defaultTuning, defaultTuningRootMidi, normalizeTuning } from '../audio/microtonal'
import type { TuningId } from '../audio/microtonal'
import type { Notation, ScaleKind } from '../audio/pitchMath'
import type { Timbre } from '../audio/synth'
import type { Language } from '../i18n'
import type { VolumeMode } from '../curriculum/catalog'
import { defaultTrainerConfig } from '../curriculum/trainer'
import { mergeDailyProgress } from './progress'
import type { DailyProgress } from './progress'

export type Palette = 'berry' | 'sky' | 'peach' | 'mint' | 'rainbow' | 'trans' | 'bi' | 'lesbian'
export type ColorMode = 'auto' | 'light' | 'dark'

export interface VocalRangeSettings {
  minMidi: number
  maxMidi: number
  tracked: boolean
  octaveAware: boolean
}

export interface Clip {
  id: string
  createdAt: number
  durationMs: number
  mimeType: string
  label: string
  targetMidi?: number
  source: 'recording' | 'ring5s' | 'import'
  blob: Blob
}

export interface UserSettings {
  language: Language
  notation: Notation
  targetMidi: number
  palette: Palette
  colorMode: ColorMode
  referenceVolume: number
  referenceMuted: boolean
  vocalRange: VocalRangeSettings
  timbre: Timbre
  tuning: TuningId
  tuningRootMidi: number
  pianoScale: ScaleKind
  bpm: number
  analysisMode: 'polyphonic' | 'voice'
  autoMic: boolean
  twoOctaves: boolean
  volumeMode: VolumeMode
  mic: MicOptions
}

export const defaultSettings: UserSettings = {
  language: 'de',
  notation: 'international',
  targetMidi: 48,
  palette: 'berry',
  colorMode: 'dark',
  referenceVolume: 0.85,
  referenceMuted: false,
  vocalRange: {
    minMidi: defaultTrainerConfig.minMidi, maxMidi: defaultTrainerConfig.maxMidi,
    tracked: false, octaveAware: defaultTrainerConfig.octaveAware,
  },
  timbre: 'warmPiano',
  tuning: defaultTuning,
  tuningRootMidi: defaultTuningRootMidi,
  pianoScale: 'off',
  bpm: 200,
  analysisMode: 'polyphonic',
  autoMic: true,
  twoOctaves: true,
  volumeMode: 'apartment',
  mic: { ...defaultMicOptions },
}

export const minBpm = 30
export const maxBpm = 200

export function normalizeBpm(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(minBpm, Math.min(maxBpm, Math.round(value))) : defaultSettings.bpm
}

function normalizeTuningRoot(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value)
    && value >= defaultTuningRootMidi && value < defaultTuningRootMidi + 12 ? value : defaultTuningRootMidi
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
      const request = indexedDB.open('learn-to-sing', 3)
      let failed = false
      request.onblocked = () => {
        failed = true
        reject(new Error('Database upgrade is blocked by another tab'))
      }
      request.onupgradeneeded = () => {
        const db = request.result
        if (failed) {
          request.transaction?.abort()
          return
        }
        if (!db.objectStoreNames.contains('clips')) db.createObjectStore('clips', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings')
        if (!db.objectStoreNames.contains('progress')) db.createObjectStore('progress', { keyPath: 'day' })
      }
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        if (failed) {
          db.close()
          return
        }
        db.onclose = () => { this.database = undefined }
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
      try {
        action(tx.objectStore(store))
      } catch (error) {
        tx.abort()
        reject(error)
      }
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
    type SavedSettings = Omit<Partial<UserSettings>, 'timbre' | 'mic' | 'tuning' | 'tuningRootMidi'> & {
      timbre?: Timbre | 'drone' | 'epiano'
      mic?: Partial<MicOptions> & { speakerAecMode?: boolean }
      tuning?: unknown
      tuningRootMidi?: unknown
      referenceVolumeVersion?: number
      recordingGateVersion?: number
      recordingGainVersion?: number
      recordingAutoLevelVersion?: number
    }
    const saved: SavedSettings | undefined =
      await resultOf(db.transaction('settings').objectStore('settings').get('user'))
    const { speakerAecMode, ...mic } = saved?.mic ?? {}
    const timbre = saved?.timbre
    const {
      referenceVolumeVersion, recordingGateVersion, recordingGainVersion, recordingAutoLevelVersion,
      referenceVolume, ...preferences
    } = saved ?? {}
    const volume = referenceVolume !== undefined && Number.isFinite(referenceVolume)
      ? referenceVolume : defaultSettings.referenceVolume
    const migratedGateDb = recordingGateVersion === undefined && mic.gateDb === -55
      ? defaultSettings.mic.gateDb : mic.gateDb
    const migratedGainDb = recordingGainVersion === undefined && mic.gainDb === 0
      ? defaultSettings.mic.gainDb : mic.gainDb
    const migratedAutoLevel = recordingAutoLevelVersion === undefined && mic.autoLevel === false
      ? defaultSettings.mic.autoLevel : mic.autoLevel
    const recordingQuality = mic.recordingQuality === 'lossless' ? 'lossless' : defaultSettings.mic.recordingQuality
    return {
      ...defaultSettings,
      ...preferences,
      bpm: normalizeBpm(preferences.bpm),
      analysisMode: preferences.analysisMode === 'voice' ? 'voice' : 'polyphonic',
      autoMic: preferences.autoMic !== false,
      twoOctaves: preferences.twoOctaves !== false,
      tuning: normalizeTuning(preferences.tuning),
      tuningRootMidi: normalizeTuningRoot(preferences.tuningRootMidi),
      vocalRange: { ...defaultSettings.vocalRange, ...preferences.vocalRange },
      referenceVolume: referenceVolumeVersion === undefined && volume === 0.55
        ? defaultSettings.referenceVolume : Math.max(0, Math.min(1, volume)),
      timbre: !timbre || timbre === 'drone' || timbre === 'epiano' ? defaultSettings.timbre : timbre,
      mic: {
        ...defaultSettings.mic,
        ...mic,
        gainDb: migratedGainDb ?? defaultSettings.mic.gainDb,
        gateDb: migratedGateDb ?? defaultSettings.mic.gateDb,
        autoLevel: migratedAutoLevel ?? defaultSettings.mic.autoLevel,
        recordingQuality,
        referenceFilter: mic.referenceFilter ?? (speakerAecMode ? 'aec' : defaultSettings.mic.referenceFilter),
      },
    }
  }

  saveSettings(settings: UserSettings) {
    return this.write('settings', store => {
      store.put({
        ...settings,
        bpm: normalizeBpm(settings.bpm),
        tuning: normalizeTuning(settings.tuning),
        tuningRootMidi: normalizeTuningRoot(settings.tuningRootMidi),
        referenceVolumeVersion: 1,
        recordingGateVersion: 1,
        recordingGainVersion: 1,
        recordingAutoLevelVersion: 1,
      }, 'user')
    })
  }

  async listProgress(): Promise<DailyProgress[]> {
    const db = await this.open()
    const days: DailyProgress[] = await resultOf(db.transaction('progress').objectStore('progress').getAll())
    return days.reverse()
  }

  saveProgress(days: DailyProgress[]) {
    return this.write('progress', store => {
      let index = 0
      function saveNext() {
        const delta = days[index++]
        if (!delta) return
        const request = store.get(delta.day)
        request.onsuccess = () => {
          const write = store.put(mergeDailyProgress(request.result, delta))
          write.onsuccess = saveNext
        }
      }
      saveNext()
    })
  }

  clearProgress() {
    return this.write('progress', store => { store.clear() })
  }

  async exportMetadata(): Promise<Blob> {
    const [clips, settings] = await Promise.all([this.listClips(), this.loadSettings()])
    const metadata = clips.map(({ blob, ...clip }) => ({ ...clip, sizeBytes: blob.size }))
    return new Blob([JSON.stringify({ version: 1, settings, clips: metadata }, null, 2)], { type: 'application/json' })
  }
}
