import { describe, expect, test } from 'bun:test';
import { isPortalImageSlot, ownPortalImageKey, portalImageScope, storedPictureLink } from './portal-images';

describe('portal images', () => {
  test('slots', () => {
    expect(isPortalImageSlot('logo')).toBe(true);
    expect(isPortalImageSlot('banner')).toBe(true);
    expect(isPortalImageSlot('favicon')).toBe(false);
  });
  test('scope is per desk', () => expect(portalImageScope(7)).toBe('portal-7'));
  test('only a desk\'s own uploads are recognised', () => {
    expect(ownPortalImageKey('/mock-storage/attachments/portal-7/avatars/abc-123.png', 7)).toBe('attachments/portal-7/avatars/abc-123.png');
    expect(ownPortalImageKey('https://cdn.example.com/files/attachments/portal-7/avatars/x.webp?v=2', 7)).toBe('attachments/portal-7/avatars/x.webp');
    expect(ownPortalImageKey('/mock-storage/attachments/portal-8/avatars/abc.png', 7)).toBeNull();
    expect(ownPortalImageKey('https://example.com/logo.png', 7)).toBeNull();
    expect(ownPortalImageKey('/mock-storage/attachments/portal-7/avatars/../../secret', 7)).toBeNull();
    expect(ownPortalImageKey(null, 7)).toBeNull();
  });
  test('a picture on this server is kept as a path', () => {
    expect(storedPictureLink('http://localhost:3000/mock-storage/attachments/portal-1/avatars/a.png')).toBe('/mock-storage/attachments/portal-1/avatars/a.png');
    expect(storedPictureLink('https://s3.example.com/bucket/attachments/portal-1/avatars/a.png')).toBe('https://s3.example.com/bucket/attachments/portal-1/avatars/a.png');
  });
});
