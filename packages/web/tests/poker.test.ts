import { describe, test, expect } from 'bun:test'
import { cardPoints, suggestedPoints, nextUnestimated } from '../lib/poker'
import { DICTIONARIES } from '../lib/i18n'
import { pokerDictionaries } from '../lib/i18n/poker'

describe('planning poker', () => {
  test('cards that are not numbers have no points', () => {
    expect(['0', '0.5', '13', '?', 'coffee'].map(cardPoints)).toEqual([0, 0.5, 13, null, null])
  })
  test('suggests the most common number, the higher one on a tie', () => {
    expect(suggestedPoints(['5', '8', '5', '?'])).toBe(5)
    expect(suggestedPoints(['3', '8'])).toBe(8)
    expect(suggestedPoints(['coffee', null])).toBeNull()
  })
  test('moves to the next issue without an estimate', () => {
    const list = [{ key: 'A', storyPoints: null }, { key: 'B', storyPoints: 3 }, { key: 'C', storyPoints: null }]
    expect(nextUnestimated(list, 'A')).toBe('C')
    expect(nextUnestimated(list, 'C')).toBe('A')
    expect(nextUnestimated(list, null)).toBe('A')
    expect(nextUnestimated([{ key: 'A', storyPoints: null }], 'A')).toBeNull()
  })
  test('every language has every planning poker string', () => {
    const all = Object.keys(pokerDictionaries.ru)
    for (const [id, dict] of Object.entries(DICTIONARIES)) expect(all.filter((k) => !(k in dict)), id).toEqual([])
  })
})
