import { create, act } from 'react-test-renderer';
import { Text } from 'react-native';
import { ATTRIBUTION, TILE_URL, mapHtml } from './html';
import MapSurface from '../MapSurface';
import { AppCtx } from '../context';

describe('the map page', () => {
  const html = mapHtml('/*leaflet*/window.L={};', '.x{}');
  it('draws OpenStreetMap tiles, names its source, and loads no script from the internet', () => {
    expect(html).toContain(TILE_URL);
    expect(html).toContain('tile.openstreetmap.org');
    expect(html).toContain('OpenStreetMap');
    expect(ATTRIBUTION).toContain('openstreetmap.org/copyright');
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=/i);
    expect(html).toContain('window.setState');
    expect(html).toContain('postMessage');
  });
  it('embeds the colours it is given as data, not as markup', () => {
    expect(mapHtml('', '', { primary: '#123456' })).toContain('"#123456"');
  });
});

describe('the map of the screens', () => {
  it('uses the real map when the phone provides one and the drawn placeholder otherwise', () => {
    const Real = (p) => <Text testID="real-map">{JSON.stringify(p.route)}</Text>;
    const find = (r, id) => r.root.findAll((n) => n.props.testID === id).length > 0;
    let r;
    act(() => {
      r = create(
        <AppCtx.Provider value={{ services: { MapView: Real } }}>
          <MapSurface route={[[1, 2]]} testID="surface" />
        </AppCtx.Provider>,
      );
    });
    expect(find(r, 'real-map')).toBe(true);
    act(() => r.unmount());
    act(() => {
      r = create(
        <AppCtx.Provider value={{ services: {} }}>
          <MapSurface testID="surface" />
        </AppCtx.Provider>,
      );
    });
    expect(find(r, 'surface')).toBe(true);
    expect(find(r, 'real-map')).toBe(false);
    act(() => r.unmount());
  });
});
