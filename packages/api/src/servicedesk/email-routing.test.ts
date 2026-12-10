import { describe, expect, test } from 'bun:test'
import { pickRoute, recipientAddresses } from './email-routing'

describe('recipientAddresses', () => {
  test('reads To, Cc and Delivered-To, lower-cased, without duplicates, most reliable header first', () => {
    expect(recipientAddresses({
      to: 'IT Help <It+VPN@Example.com>, other@x.io', cc: 'b@x.io', 'delivered-to': 'it+vpn@example.com', 'x-original-to': 'hr@example.com',
    })).toEqual(['it+vpn@example.com', 'hr@example.com', 'other@x.io', 'b@x.io'])
  })
  test('copes with missing and odd headers', () => {
    expect(recipientAddresses(undefined)).toEqual([])
    expect(recipientAddresses({ to: 'undisclosed-recipients:;' })).toEqual([])
    expect(recipientAddresses({ to: '"Doe, Jane" <jane@x.io>' })).toEqual(['jane@x.io'])
  })
})

describe('pickRoute', () => {
  const routes = [{ address: 'hr@example.com', requestTypeId: 7 }, { address: 'it+vpn@example.com', requestTypeId: 9 }]
  test('the first recipient with a route wins', () => {
    expect(pickRoute(['x@y.io', 'it+vpn@example.com', 'hr@example.com'], routes)).toBe(9)
  })
  test('no route: null, so the default request type applies', () => {
    expect(pickRoute(['x@y.io'], routes)).toBeNull()
    expect(pickRoute([], routes)).toBeNull()
    expect(pickRoute(['hr@example.com'], [])).toBeNull()
  })
  test('addresses are compared without regard to case', () => {
    expect(pickRoute(['hr@example.com'], [{ address: 'HR@Example.com', requestTypeId: 3 }])).toBe(3)
  })
})
