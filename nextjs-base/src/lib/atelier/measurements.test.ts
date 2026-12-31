import { describe, expect, it } from 'vitest'
import { optionalNumber, rateStats, type MeasurementRow } from './measurements'

describe('chronometric measurements', () => {
  it('distinguishes blank from measured zero and accepts French decimals', () => {
    expect(optionalNumber('', -99999, 99999)).toBeNull()
    expect(optionalNumber('0', -99999, 99999)).toBe(0)
    expect(optionalNumber('+3,5', -99999, 99999)).toBe(3.5)
    expect(optionalNumber('5e2', -99999, 99999)).toBeUndefined()
    expect(optionalNumber('-1', 0, 100)).toBeUndefined()
  })
  it('calculates only across measured rates, not unmeasured positions', () => {
    const rows: MeasurementRow[] = [
      { position: 'CH', rate: 2, amplitude: 260, beatError: 0 },
      { position: 'CB', rate: -4, amplitude: null, beatError: null },
      { position: '3H', rate: null, amplitude: 250, beatError: null },
    ]
    expect(rateStats(rows)).toEqual({ count: 2, average: -1, spread: 6 })
    expect(rateStats([rows[0]])).toEqual({ count: 1, average: 2, spread: null })
    expect(rateStats([rows[2]])).toBeNull()
  })
})
