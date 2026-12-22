import { create, act } from 'react-test-renderer';
import NavBanner from './NavBanner';
import { distanceText, minutesText, navText } from './copy';

const flat = (j) =>
  j == null
    ? ''
    : typeof j === 'string'
      ? j
      : Array.isArray(j)
        ? j.map(flat).join(' ')
        : flat(j.children);
const render = (nav) => {
  let r;
  act(() => {
    r = create(<NavBanner nav={nav} />);
  });
  const text = flat(r.toJSON());
  act(() => r.unmount());
  return text;
};

describe('the words of the turn by turn', () => {
  it('says each manoeuvre the way a person would, in rioplatense Spanish', () => {
    expect(navText({ type: 'depart', bearing: 90, name: 'Calle 0' })).toBe(
      'Salí hacia el este por Calle 0',
    );
    expect(navText({ type: 'depart', bearing: 355, name: '' })).toBe('Salí hacia el norte');
    expect(navText({ type: 'turn', modifier: 'right', name: 'Avenida Santa Fe' })).toBe(
      'Doblá a la derecha en Avenida Santa Fe',
    );
    expect(navText({ type: 'turn', modifier: 'slight left', name: '' })).toBe(
      'Doblá levemente a la izquierda',
    );
    expect(navText({ type: 'turn', modifier: 'uturn', name: '' })).toBe('Hacé un giro en U');
    expect(navText({ type: 'continue', name: 'Carlos Pellegrini' })).toBe(
      'Seguí por Carlos Pellegrini',
    );
    expect(navText({ type: 'roundabout', exit: 2, name: 'Calle Este' })).toBe(
      'En la rotonda, tomá la segunda salida hacia Calle Este',
    );
    expect(navText({ type: 'arrive' })).toBe('Llegaste a tu destino');
    expect(navText(null)).toBe('');
    expect(distanceText(34)).toBe('30 m');
    expect(distanceText(1234)).toBe('1,2 km');
    expect(minutesText(20)).toBe('1 min');
  });
});

describe('the navigation banner', () => {
  const base = {
    target: 'PICKUP',
    status: 'ON_ROUTE',
    remainingM: 2500,
    remainingS: 420,
    step: { type: 'depart', name: 'Calle Sur', bearing: 90 },
    next: { type: 'turn', modifier: 'left', name: 'Avenida Norte', startM: 900 },
    distanceToNextM: 300,
  };
  it('shows where to, the next turn and what remains', () => {
    const t = render(base);
    expect(t).toContain('Hacia el pasajero');
    expect(t).toContain('Doblá a la izquierda en Avenida Norte');
    expect(t).toContain('en 300 m');
    expect(t).toContain('2,5 km');
    expect(t).toContain('7 min');
    expect(t).toContain('OpenStreetMap'); // the data's attribution is part of the screen
  });
  it('says so when the driver left the route, when they arrive and when there is no map', () => {
    expect(render({ ...base, status: 'OFF_ROUTE' })).toContain('Te saliste de la ruta');
    expect(render({ ...base, target: 'DROPOFF', status: 'ARRIVED', next: null })).toContain(
      'Llegaste',
    );
    expect(render({ error: 'NO_PACK' })).toContain('No hay mapa de rutas');
    expect(render(null)).toBe('');
  });
});
