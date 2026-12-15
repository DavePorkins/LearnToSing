import { midiToHz } from '../audio/pitchMath'
import type { Studio } from './useStudio'

export function Resonance({ studio }: { studio: Studio }) {
  const { settings, copy, phase, live } = studio
  const { t } = copy
  const target = settings.targetMidi
  const inPractice = phase !== 'idle' && phase !== 'complete'
  const encouragement = live.best >= 3 ? t.lockSuccess : t.lockHelp
  const held = phase === 'complete' ? live.best : live.held
  return <section className="view" aria-labelledby="home-title">
    <h1 id="home-title">{t.home}</h1>
    <div className="resonance-grid">
      <section className="panel target-panel" aria-labelledby="target-title">
        <h2 id="target-title">{t.target}</h2>
        <div className="target-control">
          <button type="button" disabled={target <= 36} aria-label={t.semitoneDown} onClick={() => studio.setTarget(target - 1)}>{t.minus}</button>
          <div className="target-value">
            <output>{copy.note(target)}</output>
            <span>{t.frequency(copy.number(midiToHz(target), 1))}</span>
          </div>
          <button type="button" disabled={target >= 84} aria-label={t.semitoneUp} onClick={() => studio.setTarget(target + 1)}>{t.plus}</button>
        </div>
        <div className="octave-buttons">
          <button type="button" disabled={target - 12 < 36} aria-label={t.octaveDown} onClick={() => studio.setTarget(target - 12)}>{t.minusOctave}</button>
          <button type="button" disabled={target + 12 > 84} aria-label={t.octaveUp} onClick={() => studio.setTarget(target + 12)}>{t.plusOctave}</button>
        </div>
        <div className="preset-buttons" role="group" aria-label={t.target}>
          {([[45, t.lower], [57, t.middle], [64, t.higher]] as const).map(([midi, label]) =>
            <button type="button" key={midi} aria-pressed={midi === target} onClick={() => studio.setTarget(midi)}>
              <span>{label}</span><strong>{copy.note(midi)}</strong>
            </button>
          )}
        </div>
        <label className="toggle"><input checked={settings.octaveFlexible} type="checkbox"
          onChange={event => studio.setFlexible(event.currentTarget.checked)} /><span>{t.octaveFlexible}</span></label>
        <p className="secondary small">{t.octaveHelp}</p>
      </section>
      <section className="panel exercise-panel" aria-labelledby="practice-title">
        <div className="segmented" role="group" aria-label={t.mode}>
          {(['listen', 'drone'] as const).map(mode => <button type="button" key={mode} aria-pressed={settings.mode === mode}
            onClick={() => { studio.stopPractice(); studio.updateSettings({ mode }) }}>{t[mode]}</button>)}
        </div>
        <div className="exercise-copy">
          <h2 id="practice-title">{settings.mode === 'listen' ? t.listenTitle : t.droneTitle}</h2>
          <p>{settings.mode === 'listen' ? t.listenHelp : t.droneHelp}</p>
        </div>
        <div className="exercise-controls">
          <button className={inPractice ? '' : 'primary'} type="button" disabled={studio.mic === 'starting'}
            onClick={inPractice ? studio.stopPractice : () => void studio.startPractice()}>
            {settings.mode === 'listen' ? inPractice ? t.cancelListen : t.startListen : inPractice ? t.stopDrone : t.startDrone}
          </button>
          <span className={'phase ' + (phase === 'sing' || phase === 'drone' ? 'phase-active' : '')} role="status">
            {phase === 'drone' ? t.practiceDrone : t[phase]}
          </span>
        </div>
        <div className="lock-meter">
          <div><label htmlFor="steady-match">{t.lockMeter}</label><output>{t.seconds(copy.number(held, 1))}</output></div>
          <progress id="steady-match" max={3} value={Math.min(3, held)} />
          <p className={live.best >= 3 ? 'locked small' : 'secondary small'}>{encouragement}</p>
        </div>
      </section>
    </div>
  </section>
}
