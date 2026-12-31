'use client'

import { useState } from 'react'
import { POSITIONS, PHASES, optionalNumber, rateStats, type Position, type Phase, type Measurements, type MeasurementRow } from '@/lib/atelier/measurements'

const field = 'w-full min-w-0 border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm focus:border-black focus:outline-none dark:border-neutral-700 dark:bg-neutral-800 dark:focus:border-white'
const primary = 'border border-black bg-black px-4 py-2.5 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:border-white dark:bg-white dark:text-black'
type Draft = { position: Position; rate: string; amplitude: string; beatError: string }
const emptyRows = (): Draft[] => POSITIONS.map(({ value }) => ({ position: value, rate: '', amplitude: '', beatError: '' }))
const format = (value: number | null, unit: string, signed = false) => value === null ? '—' :
  (signed && value > 0 ? '+' : '') + new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(value) + (unit === '°' ? unit : ' ' + unit)

export function MeasurementTable({ value }: { value: Measurements }) {
  const stats = rateStats(value.rows)
  return (
    <div className="mt-3 space-y-3">
      <dl className="flex flex-wrap gap-x-6 gap-y-2 bg-neutral-50 p-3 text-xs dark:bg-neutral-800">
        <div><dt className="text-neutral-500">Phase</dt><dd className="font-medium">{PHASES[value.phase]}</dd></div>
        {value.measuredOn && <div><dt className="text-neutral-500">Date du relevé</dt><dd>{value.measuredOn.split('-').reverse().join('/')}</dd></div>}
        {value.frequency !== null && <div><dt className="text-neutral-500">Fréquence</dt><dd>{format(value.frequency, 'A/h')}</dd></div>}
        {value.liftAngle !== null && <div><dt className="text-neutral-500">Angle de levée</dt><dd>{format(value.liftAngle, '°')}</dd></div>}
      </dl>
      {value.conditions && <p className="whitespace-pre-wrap break-words text-sm">{value.conditions}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[400px] text-sm tabular-nums">
          <thead className="border-b border-neutral-200 text-left text-xs text-neutral-500 dark:border-neutral-700">
            <tr><th className="pb-2 pr-2 font-medium">Position</th><th className="pb-2 text-right font-medium">Marche (s/j)</th><th className="pb-2 pl-2 text-right font-medium">Amplitude (°)</th><th className="pb-2 pl-2 text-right font-medium">Repère (ms)</th></tr>
          </thead>
          <tbody>{POSITIONS.map(position => {
            const row = value.rows.find(item => item.position === position.value)
            return <tr key={position.value} className="border-b border-neutral-100 dark:border-neutral-800">
              <th scope="row" className="py-2 pr-2 text-left font-normal">{position.label}</th>
              <td className="whitespace-nowrap text-right">{format(row?.rate ?? null, 's/j', true)}</td>
              <td className="whitespace-nowrap pl-2 text-right">{format(row?.amplitude ?? null, '°')}</td>
              <td className="whitespace-nowrap pl-2 text-right">{format(row?.beatError ?? null, 'ms')}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
      <p className="text-xs text-neutral-500">— : non mesuré / non renseigné.</p>
      {stats && <dl className="grid gap-3 bg-neutral-50 p-3 sm:grid-cols-2 dark:bg-neutral-800">
        <div><dt className="text-xs text-neutral-500">Marche moyenne ({stats.count} position{stats.count === 1 ? '' : 's'})</dt><dd className="font-semibold tabular-nums">{format(stats.average, 's/j', true)}</dd></div>
        <div><dt className="text-xs text-neutral-500">Écart max–min des marches</dt><dd className="font-semibold tabular-nums">{format(stats.spread, 's/j')}</dd></div>
      </dl>}
      <p className="text-xs text-neutral-500">Résultats de test ; aucune conformité ni étanchéité n’est déduite automatiquement.</p>
    </div>
  )
}

export function AtelierMeasurementForm({ quality, busy, onSave }: {
  quality: boolean; busy: boolean; onSave: (measurements: Measurements, shared: boolean, after: () => void) => void
}) {
  const [open, setOpen] = useState(false)
  const [phase, setPhase] = useState<Phase>(quality ? 'after' : 'before')
  const [measuredOn, setMeasuredOn] = useState('')
  const [frequency, setFrequency] = useState('')
  const [liftAngle, setLiftAngle] = useState('')
  const [conditions, setConditions] = useState('')
  const [rows, setRows] = useState<Draft[]>(emptyRows)
  const [shared, setShared] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const currentPhase = phase === 'after' && !quality ? 'during' : phase
  const frequencyNum = optionalNumber(frequency, 1, 10000000)
  const liftAngleNum = optionalNumber(liftAngle, 1, 180)
  let valid = frequencyNum !== undefined && (frequencyNum === null || Number.isInteger(frequencyNum)) && liftAngleNum !== undefined
  const normalized: MeasurementRow[] = []
  for (const row of rows) {
    const rate = optionalNumber(row.rate, -99999, 99999)
    const amplitude = optionalNumber(row.amplitude, 0, 500)
    const beatError = optionalNumber(row.beatError, 0, 100)
    if (rate === undefined || amplitude === undefined || beatError === undefined) { valid = false; continue }
    if (rate !== null || amplitude !== null || beatError !== null) normalized.push({ position: row.position, rate, amplitude, beatError })
  }
  valid = valid && normalized.length > 0
  function reset() {
    setOpen(false); setRows(emptyRows()); setMeasuredOn(''); setFrequency(''); setLiftAngle(''); setConditions(''); setShared(false); setAttempted(false)
  }
  function change(position: Position, key: 'rate' | 'amplitude' | 'beatError', value: string) {
    setRows(current => current.map(row => row.position === position ? { ...row, [key]: value } : row))
  }

  return (
    <div className="mt-5 border border-neutral-200 p-4 dark:border-neutral-700">
      <button type="button" className="flex w-full items-center justify-between gap-3 text-left font-semibold" aria-expanded={open} onClick={() => setOpen(current => !current)} disabled={busy}>
        <span>Ajouter un relevé chronométrique</span><span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      {open && <form className="mt-4 space-y-4" onSubmit={event => {
        event.preventDefault()
        setAttempted(true)
        if (!valid || frequencyNum === undefined || liftAngleNum === undefined) return
        onSave({ phase: currentPhase, measuredOn: measuredOn || null, frequency: frequencyNum, liftAngle: liftAngleNum,
          conditions: conditions.trim(), rows: normalized }, shared, reset)
      }}>
        <fieldset disabled={busy} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">Phase du relevé
              <select className={field + ' mt-1'} value={currentPhase} onChange={event => setPhase(event.target.value as Phase)}>
                {Object.entries(PHASES).filter(([key]) => quality || key !== 'after').map(([key, value]) => <option key={key} value={key}>{value}</option>)}
              </select>
            </label>
            <label className="block text-sm">Date du relevé (facultative)
              <input className={field + ' mt-1'} type="date" value={measuredOn} onChange={event => setMeasuredOn(event.target.value)} />
            </label>
            <label className="block text-sm">Fréquence (alternances/heure, facultative)
              <input className={field + ' mt-1'} inputMode="numeric" placeholder="Ex. 18000" maxLength={8} value={frequency} onChange={event => setFrequency(event.target.value)} />
            </label>
            <label className="block text-sm">Angle de levée (°, facultatif)
              <input className={field + ' mt-1'} inputMode="decimal" placeholder="Ex. 52" maxLength={12} value={liftAngle} onChange={event => setLiftAngle(event.target.value)} />
            </label>
          </div>
          <p className="text-xs text-neutral-500">Renseignez seulement les valeurs réellement relevées. Une case vide signifie non mesuré. Les positions verticales désignent le repère du cadran orienté vers le haut.</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="text-left text-xs text-neutral-500"><tr><th className="pb-2 pr-2 font-medium">Position</th><th className="pb-2 pr-2 font-medium">Marche (s/j)</th><th className="pb-2 pr-2 font-medium">Amplitude (°)</th><th className="pb-2 font-medium">Repère (ms)</th></tr></thead>
              <tbody>{rows.map(row => <tr key={row.position}>
                <th scope="row" className="py-1 pr-3 text-left font-medium">{POSITIONS.find(position => position.value === row.position)?.label}</th>
                {(['rate', 'amplitude', 'beatError'] as const).map(key => <td key={key} className="min-w-[5rem] p-1">
                  <input aria-label={row.position + ' ' + ({ rate: 'Marche', amplitude: 'Amplitude', beatError: 'Repère' })[key]} className={field} inputMode="decimal" maxLength={14} placeholder="—" value={row[key]} onChange={event => change(row.position, key, event.target.value)} />
                </td>)}
              </tr>)}</tbody>
            </table>
          </div>
          <label className="block text-sm">Conditions de mesure / observations (facultatif)
            <textarea className={field + ' mt-1'} rows={3} maxLength={2000} placeholder="Ex. Remontage complet, relevé au chronocomparateur" value={conditions} onChange={event => setConditions(event.target.value)} />
          </label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={shared} onChange={event => setShared(event.target.checked)} />Partager ce relevé et ses observations avec le client.</label>
          {attempted && !valid && <p role="alert" className="text-sm text-red-700 dark:text-red-300">Renseignez au moins une valeur valide. Vérifiez la fréquence et les unités du relevé.</p>}
          <button type="submit" className={primary} disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer le relevé de test'}</button>
        </fieldset>
      </form>}
    </div>
  )
}
