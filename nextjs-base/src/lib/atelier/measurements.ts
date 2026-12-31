export const POSITIONS = [
  { value: 'CH', label: 'CH — Cadran haut' },
  { value: 'CB', label: 'CB — Cadran bas' },
  { value: '3H', label: '3 h haut' },
  { value: '6H', label: '6 h haut' },
  { value: '9H', label: '9 h haut' },
  { value: '12H', label: '12 h haut' },
] as const
export const PHASES = { before: 'Avant intervention', during: 'Intermédiaire', after: 'Après intervention' } as const
export type Position = (typeof POSITIONS)[number]['value']
export type Phase = keyof typeof PHASES
export type MeasurementRow = { position: Position; rate: number | null; amplitude: number | null; beatError: number | null }
export type Measurements = { phase: Phase; measuredOn: string | null; frequency: number | null; liftAngle: number | null; conditions: string; rows: MeasurementRow[] }

/** Blank is missing, not a measured zero. Undefined flags a non-numeric or out-of-range entry. */
export function optionalNumber(input: string, min: number, max: number): number | null | undefined {
  const value = input.trim()
  if (!value) return null
  if (!/^[+-]?\d+(?:[,.]\d+)?$/.test(value)) return undefined
  const numeric = Number(value.replace(',', '.'))
  return Number.isFinite(numeric) && numeric >= min && numeric <= max ? numeric : undefined
}

export function rateStats(rows: MeasurementRow[]) {
  const values = rows.flatMap(row => row.rate === null ? [] : [row.rate])
  if (!values.length) return null
  return { count: values.length, average: values.reduce((a, b) => a + b, 0) / values.length,
    spread: values.length > 1 ? Math.max(...values) - Math.min(...values) : null }
}
