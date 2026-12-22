import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';
import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';
import { MapPlaceholder } from '../kit';
import { colors } from '../../app/theme';
import { mapHtml } from './html';

const JS = require('../../../assets/map/leaflet.js.txt');
const CSS = require('../../../assets/map/leaflet.css.txt');
// OpenStreetMap asks apps to identify themselves
const USER_AGENT = 'Viajecito/0.1 (OpenStreetMap client; +https://github.com/viajecito)';

let html = null;
async function loadHtml() {
  if (!html)
    html = (async () => {
      const read = async (m) => {
        const a = Asset.fromModule(m);
        await a.downloadAsync();
        return FileSystem.readAsStringAsync(a.localUri);
      };
      return mapHtml(await read(JS), await read(CSS), {
        primary: colors.primary,
        accent: colors.accent,
        success: colors.success,
      });
    })().catch((e) => {
      html = null;
      throw e;
    });
  return html;
}

const pair = (p) => (p ? [p.lat, p.lng] : null);

/**
 * The map: OpenStreetMap tiles in a local page (Leaflet). Until the page is ready, or if it cannot load, the drawn placeholder is shown, so a
 * screen never waits for a map. `route` is a list of [lat, lng].
 * @param {{pickup?:{lat:number,lng:number}, dropoff?:object, driver?:object, route?:number[][], follow?:boolean, testID?:string}} p
 */
export default function MapView({
  pickup,
  dropoff,
  driver,
  route,
  follow,
  testID,
  bottomInset = 0,
}) {
  const [page, setPage] = useState(null);
  const [ready, setReady] = useState(false);
  const web = useRef(null);

  useEffect(() => {
    let live = true;
    loadHtml()
      .then((h) => live && setPage(h))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const state = {
    pickup: pair(pickup),
    dropoff: pair(dropoff),
    me: pair(driver),
    route: route ?? null,
    follow: !!follow,
    inset: bottomInset,
  };
  const json = JSON.stringify(state);
  useEffect(() => {
    if (ready) web.current?.injectJavaScript(`window.setState(${json});true;`);
  }, [json, ready]);

  if (!page)
    return <MapPlaceholder pickup={pickup} dropoff={dropoff} driver={driver} testID={testID} />;
  return (
    <View style={{ flex: 1 }} testID={testID ?? 'map'}>
      <WebView
        ref={web}
        source={{ html: page, baseUrl: 'https://viajecito.invalid/' }}
        originWhitelist={['about:*', 'https://*']}
        userAgent={USER_AGENT}
        javaScriptEnabled
        domStorageEnabled
        cacheEnabled // tiles are cached by the web view as the tile servers allow: the map is a cache of what was looked at, not an offline map
        onMessage={(e) => {
          try {
            if (JSON.parse(e.nativeEvent.data).t === 'ready') setReady(true);
          } catch {
            /* not ours */
          }
        }}
        onShouldStartLoadWithRequest={(r) =>
          r.url.startsWith('about:') || r.url.startsWith('https://viajecito.invalid')
        } // the page never navigates away
        setSupportMultipleWindows={false}
        overScrollMode="never"
        style={{ flex: 1, backgroundColor: '#e9e7e0' }}
      />
    </View>
  );
}
