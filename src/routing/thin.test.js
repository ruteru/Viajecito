/** @jest-environment node */
import { thin } from './thin';

describe('thinning a route for the screen', () => {
  it('turns a straight stretch into one segment and keeps the corners', () => {
    const straight = Array.from({ length: 1000 }, (_, i) => [-34.6, -58.4 + i * 0.00001]);
    expect(thin(straight)).toHaveLength(2);
    const L = [
      ...straight,
      ...Array.from({ length: 500 }, (_, i) => [-34.6 + (i + 1) * 0.00001, straight[999][1]]),
    ];
    const t = thin(L);
    expect(t).toHaveLength(3);
    expect(t[1]).toEqual(straight[999]);
    expect(t[0]).toEqual(L[0]);
    expect(t[2]).toEqual(L[L.length - 1]);
  });
  it('caps the number of points and passes small routes through', () => {
    const wiggle = Array.from({ length: 5000 }, (_, i) => [
      -34.6 + (i % 2 ? 0.0003 : 0),
      -58.4 + i * 0.0001,
    ]);
    const t = thin(wiggle, { max: 100 });
    expect(t.length).toBeLessThanOrEqual(100);
    expect(t[0]).toEqual(wiggle[0]);
    expect(t[t.length - 1]).toEqual(wiggle[4999]);
    expect(thin([[1, 2]])).toEqual([[1, 2]]);
    expect(
      thin([
        [1, 2],
        [3, 4],
      ]),
    ).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });
});
