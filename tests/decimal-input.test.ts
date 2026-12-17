import { describe, expect, it } from 'vitest'
import { cleanDecimal, decimalOf } from '@/shared/decimal-input'

describe('金额输入清洗', () => {
  it('保留小数点并逐字符输入合法', () => {
    expect(cleanDecimal('27499')).toBe('27499')
    expect(cleanDecimal('27499.')).toBe('27499.')
    expect(cleanDecimal('27499.55')).toBe('27499.55')
  })

  it('去掉重复小数点与非法字符', () => {
    expect(cleanDecimal('1.2.3')).toBe('1.23')
    expect(cleanDecimal('12a3元')).toBe('123')
    expect(cleanDecimal('--5')).toBe('5')
  })

  it('累计收益允许首位负号', () => {
    expect(cleanDecimal('-123.45', true)).toBe('-123.45')
    expect(cleanDecimal('12-3', true)).toBe('123')
    expect(cleanDecimal('-', true)).toBe('-')
  })

  it('转数字：空值与非法值返回 null', () => {
    expect(decimalOf('27499.55')).toBe(27499.55)
    expect(decimalOf('-12.5')).toBe(-12.5)
    expect(decimalOf('')).toBeNull()
    expect(decimalOf('-')).toBeNull()
    expect(decimalOf('.')).toBeNull()
  })
})
