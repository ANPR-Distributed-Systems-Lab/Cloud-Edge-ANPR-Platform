import { GeoPoint } from '../../../../api/generated/operations';
import { insideCircle } from './radial-map';

const CENTER: GeoPoint = { lat: 50.2885, lon: 18.6754 };
const RADIUS = 500;
const METRES_PER_DEGREE = 111_194.93;

/** A point the given metres east and north of the centre. */
function at(east: number, north = 0): GeoPoint {
  const lonScale = Math.cos((CENTER.lat * Math.PI) / 180);
  return {
    lat: CENTER.lat + north / METRES_PER_DEGREE,
    lon: CENTER.lon + east / (METRES_PER_DEGREE * lonScale),
  };
}

/** How far from the centre a point is, in metres. */
function distance(point: GeoPoint): number {
  const lonScale = Math.cos((CENTER.lat * Math.PI) / 180);
  return Math.hypot(
    (point.lon - CENTER.lon) * lonScale * METRES_PER_DEGREE,
    (point.lat - CENTER.lat) * METRES_PER_DEGREE,
  );
}

describe('insideCircle', () => {
  it('keeps a line that is all inside as it is', () => {
    const line = [at(-100), at(0), at(100, 50)];

    expect(insideCircle(line, CENTER, RADIUS)).toEqual([line]);
  });

  it('ends a line that drives in and out on the edge of the circle', () => {
    const parts = insideCircle([at(-560), at(0), at(560)], CENTER, RADIUS);

    expect(parts).toHaveLength(1);
    expect(parts[0]).toHaveLength(3);
    expect(distance(parts[0][0])).toBeCloseTo(RADIUS, 0);
    expect(parts[0][1]).toEqual(at(0));
    expect(distance(parts[0][2])).toBeCloseTo(RADIUS, 0);
  });

  it('keeps the bit of a line between two points of the margin that cuts the circle', () => {
    const parts = insideCircle([at(-300, 450), at(300, 450)], CENTER, RADIUS);

    expect(parts).toHaveLength(1);
    expect(parts[0].map(distance).map(Math.round)).toEqual([RADIUS, RADIUS]);
  });

  it('leaves out a line that only went past the circle', () => {
    expect(insideCircle([at(520, -100), at(520, 100)], CENTER, RADIUS)).toEqual([]);
    expect(insideCircle([at(550)], CENTER, RADIUS)).toEqual([]);
  });

  it('keeps a single point inside as it is', () => {
    expect(insideCircle([at(100)], CENTER, RADIUS)).toEqual([[at(100)]]);
  });

  it('splits a line that leaves the circle and comes back into two parts', () => {
    const parts = insideCircle([at(0), at(560), at(0, 100)], CENTER, RADIUS);

    expect(parts).toHaveLength(2);
    expect(parts[0][0]).toEqual(at(0));
    expect(distance(parts[0][1])).toBeCloseTo(RADIUS, 0);
    expect(distance(parts[1][0])).toBeCloseTo(RADIUS, 0);
    expect(parts[1][1]).toEqual(at(0, 100));
  });
});
