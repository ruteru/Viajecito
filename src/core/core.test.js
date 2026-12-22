import {
  evaluateRideStart,
  evaluateTrip,
  generatePin,
  pinsMatch,
  isValidArgentinePlate,
  buildShareMessage,
} from './index';
const creds = {
  driverId: 'd1',
  fullName: 'Juan Pérez',
  plate: 'AB123CD',
  licenseClass: 'D1',
  vehicleType: 1,
  make: 'TOYOTA',
  model: 'COROLLA',
  licenseExpires: '2027-01-01',
  vtvExpires: '2027-01-01',
  insuranceExpires: '2027-01-01',
};
const good = {
  today: '2026-12-21',
  credentials: creds,
  trustedContacts: [{ name: 'Mamá', phone: '+5491155550000' }],
  observedPlate: 'ab 123 cd',
  expectedPin: '0427',
  givenPin: '0427',
  identity: { counterpartVerified: true, counterpartAdult: true, nameMatchesCredentials: true },
  fare: { agreed: true, prepaid: false, prepaidConfirmed: false },
};
describe('evaluateRideStart (fails closed)', () => {
  it('passes when everything checks out', () => {
    expect(evaluateRideStart(good)).toEqual({ ok: true });
  });
  it.each([
    ['NO_TRUSTED_CONTACT', { trustedContacts: [] }],
    ['PLATE_MISMATCH', { observedPlate: 'ZZ999ZZ' }],
    ['PIN_MISMATCH', { givenPin: '0428' }],
    ['FARE_NOT_AGREED', { fare: { agreed: false, prepaid: false, prepaidConfirmed: false } }],
    ['FARE_NOT_AGREED', { fare: undefined }],
    [
      'IDENTITY_NOT_VERIFIED',
      {
        identity: {
          counterpartVerified: false,
          counterpartAdult: true,
          nameMatchesCredentials: true,
        },
      },
    ],
    ['IDENTITY_NOT_VERIFIED', { identity: undefined }],
    [
      'COUNTERPART_NOT_ADULT',
      {
        identity: {
          counterpartVerified: true,
          counterpartAdult: false,
          nameMatchesCredentials: true,
        },
      },
    ],
    [
      'DRIVER_NAME_MISMATCH',
      {
        identity: {
          counterpartVerified: true,
          counterpartAdult: true,
          nameMatchesCredentials: false,
        },
      },
    ],
    [
      'PREPAYMENT_NOT_CONFIRMED',
      { fare: { agreed: true, prepaid: true, prepaidConfirmed: false } },
    ],
    ['LICENSE_EXPIRED', { credentials: { ...creds, licenseExpires: '2026-12-20' } }],
    ['VTV_EXPIRED', { credentials: { ...creds, vtvExpires: '2025-01-01' } }],
    ['INSURANCE_EXPIRED', { credentials: { ...creds, insuranceExpires: '2025-01-01' } }],
    ['LICENSE_NOT_PROFESSIONAL', { credentials: { ...creds, licenseClass: 'B1' } }],
    ['PLATE_INVALID', { credentials: { ...creds, plate: '12' }, observedPlate: '12' }],
  ])('blocks on %s', (failure, patch) => {
    const r = evaluateRideStart({ ...good, ...patch });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failures).toContain(failure);
  });
  it('treats missing or malformed dates as expired (fail closed)', () => {
    for (const bad of [undefined, null, '', '21/12/2027', '2027-1-1', 20270101]) {
      const r = evaluateRideStart({ ...good, credentials: { ...creds, vtvExpires: bad } });
      expect(r.ok).toBe(false);
    }
  });

  it('never throws and never passes on malformed input', () => {
    expect(evaluateRideStart({ ...good, credentials: undefined })).toEqual({
      ok: false,
      failures: ['INVALID_INPUT'],
    });
    expect(evaluateRideStart({ ...good, today: 'hoy' }).ok).toBe(false);
  });

  it('a document that expires today is still valid today', () => {
    const r = evaluateRideStart({ ...good, credentials: { ...creds, vtvExpires: '2026-12-21' } });
    expect(r.ok).toBe(true);
  });
});
describe('plates and PINs', () => {
  it('accepts old and Mercosur formats only', () => {
    expect(isValidArgentinePlate('ABC123')).toBe(true);
    expect(isValidArgentinePlate('ab-123-cd')).toBe(true);
    expect(isValidArgentinePlate('A1B2C3')).toBe(false);
    expect(isValidArgentinePlate('123 ABC')).toBe(true); // motorbike, old
    expect(isValidArgentinePlate('A123BCD')).toBe(true); // motorbike, Mercosur
    expect(isValidArgentinePlate('1234ABC')).toBe(false);
    expect(isValidArgentinePlate('A123BCD', 1)).toBe(false); // a motorbike plate on a car
    expect(isValidArgentinePlate('AB123CD', 2)).toBe(false);
    expect(isValidArgentinePlate('123ABC', 2)).toBe(true);
  });
  it('generates 4-digit PINs without bias artefacts', () => {
    let i = 0;
    const seq = [new Uint8Array([0xff, 0xff]), new Uint8Array([0x01, 0xa7])]; // first is rejected (65535 >= 60000)
    const pin = generatePin(() => seq[i++]);
    expect(pin).toBe('0423'); // 0x01a7 = 423
  });
  it('compares PINs exactly', () => {
    expect(pinsMatch('1234', '1234')).toBe(true);
    expect(pinsMatch('1234', '1235')).toBe(false);
    expect(pinsMatch('1234', '123')).toBe(false);
  });
});
describe('evaluateTrip', () => {
  // ~1.1 km straight line along a meridian in Buenos Aires
  const route = [
    { lat: -34.6, lng: -58.4 },
    { lat: -34.61, lng: -58.4 },
  ];
  const t0 = 1_000_000;
  it('is quiet on route with fresh samples', () => {
    const s = [{ at: t0, position: { lat: -34.605, lng: -58.4 } }];
    expect(evaluateTrip(route, s, t0 + 5000, false)).toEqual([]);
  });
  it('flags deviation (~900 m east of route)', () => {
    const s = [{ at: t0, position: { lat: -34.605, lng: -58.39 } }];
    const a = evaluateTrip(route, s, t0 + 1000, false);
    expect(a.some((x) => x.kind === 'ROUTE_DEVIATION')).toBe(true);
  });
  it('does not flag deviation when there is no route', () => {
    const s = [{ at: t0, position: { lat: -34.605, lng: -58.39 } }];
    expect(evaluateTrip([], s, t0 + 1000, false)).toEqual([]);
  });
  it('flags a long stop', () => {
    const p = { lat: -34.605, lng: -58.4 };
    const s = [0, 60_000, 120_000, 200_000].map((d) => ({ at: t0 + d, position: p }));
    const a = evaluateTrip(route, s, t0 + 201_000, false);
    expect(a.some((x) => x.kind === 'STOPPED_TOO_LONG')).toBe(true);
  });
  it('flags missing location updates and missed check-ins', () => {
    const s = [{ at: t0, position: { lat: -34.605, lng: -58.4 } }];
    const a = evaluateTrip(route, s, t0 + 120_000, true).map((x) => x.kind);
    expect(a).toEqual(expect.arrayContaining(['NO_LOCATION_UPDATES', 'CHECK_IN_MISSED']));
  });
});
describe('share message', () => {
  it('contains plate, driver and emergency number', () => {
    const m = buildShareMessage({
      riderName: 'Ana',
      driverName: 'Juan',
      plate: 'ab123cd',
      position: { lat: -34.6, lng: -58.4 },
    });
    expect(m).toContain('AB123CD');
    expect(m).toContain('Juan');
    expect(m).toContain('911');
    expect(m).toContain('mlat=-34.60000&mlon=-58.40000');
  });
});
