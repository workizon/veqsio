import { describe, expect, test } from 'bun:test'
import { imageNameFromKey, pageImageKey, pageImageUrl, parsePageImageName } from './images'

const good = '0b1c2d3e-1111-4222-8333-444455556666.png'
describe('page images', () => {
  test('accepts only generated names', () => {
    expect(parsePageImageName(good)).toBe(good)
    expect(parsePageImageName('../x.png')).toBeNull()
    expect(parsePageImageName('0b1c2d3e-1111-4222-8333-444455556666.svg')).toBeNull()
    expect(parsePageImageName('a/' + good)).toBeNull()
  })
  test('key is private (not an avatars key) and url is relative', () => {
    expect(pageImageKey(7, good)).toBe(`attachments/page-7/images/${good}`)
    expect(pageImageKey(7, good)).not.toContain('/avatars/')
    expect(pageImageUrl(7, good)).toBe(`/rest/api/2/pages/7/images/${good}`)
  })
  test('name from key', () => {
    expect(imageNameFromKey(`attachments/page-7/images/${good}`)).toBe(good)
    expect(imageNameFromKey('attachments/page-7/images/evil.svg')).toBeNull()
  })
})
