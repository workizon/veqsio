import { describe, expect, test } from 'bun:test'
import { cellDate, cellNumber, columnKind, rowMatches, sortedOrder } from '../lib/table-tools'

describe('table tools', () => {
  test('numbers', () => {
    expect(cellNumber('42')).toBe(42)
    expect(cellNumber('1,234.5')).toBe(1234.5)
    expect(cellNumber('1 234')).toBe(1234)
    expect(cellNumber('12,5')).toBe(12.5)
    expect(cellNumber('$5')).toBe(5)
    expect(cellNumber('12%')).toBe(12)
    expect(cellNumber('-3')).toBe(-3)
    expect(cellNumber('abc')).toBeNull()
    expect(cellNumber('')).toBeNull()
    expect(cellNumber('2026-12-11')).toBeNull()
  })
  test('dates', () => {
    expect(cellDate('2026-12-11')).not.toBeNull()
    expect(cellDate('11/12/2026')).not.toBeNull()
    expect(cellDate('42')).toBeNull()
    expect(cellDate('hello')).toBeNull()
  })
  test('column kind ignores empty cells', () => {
    expect(columnKind(['1', '', '30'])).toBe('number')
    expect(columnKind(['2026-01-02', '2025-03-04'])).toBe('date')
    expect(columnKind(['1', 'x'])).toBe('text')
    expect(columnKind(['', ' '])).toBe('text')
  })
  test('numeric sort is numeric, not alphabetical', () => {
    expect(sortedOrder(['10', '9', '100'], 'asc')).toEqual([1, 0, 2])
    expect(sortedOrder(['10', '9', '100'], 'desc')).toEqual([2, 0, 1])
  })
  test('empty cells stay last in both directions, ties keep order', () => {
    expect(sortedOrder(['b', '', 'a', 'a'], 'asc')).toEqual([2, 3, 0, 1])
    expect(sortedOrder(['b', '', 'a', 'a'], 'desc')).toEqual([0, 2, 3, 1])
  })
  test('text sort is case-insensitive with natural numbers', () => {
    expect(sortedOrder(['item 10', 'Item 2', 'item 1'], 'asc')).toEqual([2, 1, 0])
  })
  test('dates sort by time', () => {
    expect(sortedOrder(['2026-12-01', '2025-01-01', '2026-01-01'], 'asc')).toEqual([1, 2, 0])
  })
  test('filter needs every word', () => {
    expect(rowMatches('Alice Smith Sales', 'alice sales')).toBe(true)
    expect(rowMatches('Alice Smith Sales', 'alice ops')).toBe(false)
    expect(rowMatches('anything', '  ')).toBe(true)
  })
})
