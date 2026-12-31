import { describe, expect, it } from 'vitest'
import { centsInput, eurosToCents } from './quote'

describe('quote amount conversion', () => {
  it('parses decimal commas without rounding', () => {
    expect(eurosToCents('40,00')).toBe(4000)
    expect(eurosToCents('12,3')).toBe(1230)
    expect(eurosToCents('0.01')).toBe(1)
    expect(centsInput(1999)).toBe('19,99')
    expect(eurosToCents(centsInput(4000))).toBe(4000)
  })
  it('rejects invalid prices', () => {
    for (const value of ['','-1','1,234','1e3','1 000','100000,01','NaN']) expect(eurosToCents(value)).toBeNull()
  })
})
