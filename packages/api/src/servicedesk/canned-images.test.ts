import { describe, expect, test } from 'bun:test'
import { cannedImageKey, cannedImageUrl, cannedNameFromKey, parseCannedImageName } from './canned-images'

const NAME = '0b5c5f6e-9d0a-4a52-8c53-3b0c1f0e7a11.png'

describe('canned response pictures', () => {
  test('only generated names are accepted', () => {
    expect(parseCannedImageName(NAME)).toBe(NAME)
    for (const bad of ['../x.png', 'a.png', `${NAME}/..`, NAME.replace('png', 'svg'), '']) expect(parseCannedImageName(bad)).toBeNull()
  })
  test('key and url are built from the desk id', () => {
    expect(cannedImageKey(3, NAME)).toBe(`attachments/desk-3/canned/${NAME}`)
    expect(cannedImageUrl(3, NAME)).toBe(`/rest/servicedeskapi/servicedesk/3/canned-images/${NAME}`)
    expect(cannedNameFromKey(`attachments/desk-3/canned/${NAME}`)).toBe(NAME)
  })
})
