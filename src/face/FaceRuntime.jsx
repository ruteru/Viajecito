import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';
import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';
import { FACE_FILES } from './models';
import { FACE_MODULES } from './assets';
import { FACE_RUNTIME_HTML } from './runtimeHtml';
import { b64ToFloat32, bytesToB64 } from './b64';

const CHUNK = 400_000; // characters of base64 per message
const ORDER = ['ortjs', 'ortwasm', 'yunet', 'sface', 'fasv2', 'fasv1se', 'faceattr'];

/**
 * Hosts the model runtime (a WebView with no network). Mount it, and `onRunner(runner)` is called once it is ready; `runner.run(model, inputs)`
 * follows the contract in pipeline.js. Every file is hashed by the page and the hash is compared HERE with the pinned value before the
 * page is told to start: if one differs nothing runs and `onError('MODEL_TAMPERED:<name>')` is called.
 */
export default function FaceRuntime({ onRunner, onError, onProgress }) {
  const web = useRef(null);
  const pending = useRef(new Map());
  const seq = useRef(0);
  const verified = useRef(new Set());
  const alive = useRef(true);
  const started = useRef(false);

  const send = (m) => web.current?.injectJavaScript(`window.__recv(${JSON.stringify(m)});true;`);

  const runner = useRef({
    run: (model, inputs) =>
      new Promise((resolve, reject) => {
        const id = ++seq.current;
        const timer = setTimeout(() => {
          pending.current.delete(id);
          reject(new Error('FACE_RUNTIME_TIMEOUT'));
        }, 60_000);
        pending.current.set(id, { resolve, reject, timer });
        const wire = {};
        for (const [name, t] of Object.entries(inputs))
          wire[name] = { dims: t.dims, scale: t.scale, b64: bytesToB64(t.data) };
        send({ t: 'run', id, model, inputs: wire });
      }),
  }).current;

  async function pushAssets() {
    for (let k = 0; k < ORDER.length && alive.current; k++) {
      const name = ORDER[k];
      onProgress?.({ name, step: k, of: ORDER.length });
      const asset = Asset.fromModule(FACE_MODULES[name]);
      await asset.downloadAsync();
      const b64 = await FileSystem.readAsStringAsync(asset.localUri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      for (let i = 0, n = Math.ceil(b64.length / CHUNK); i < n; i++)
        send({ t: 'chunk', name, i, n, b64: b64.slice(i * CHUNK, (i + 1) * CHUNK) });
      send({ t: 'end', name });
    }
  }

  function onMessage(e) {
    let m;
    try {
      m = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (m.t === 'page') {
      if (started.current) return;
      started.current = true;
      pushAssets().catch((err) => onError?.(`ASSETS:${err?.message ?? err}`));
    } else if (m.t === 'hash') {
      const key = Object.keys(FACE_FILES).find((k) => k === m.name);
      if (!key || FACE_FILES[key].sha256 !== m.sha256) return onError?.(`MODEL_TAMPERED:${m.name}`);
      verified.current.add(m.name);
      if (ORDER.every((n) => verified.current.has(n))) send({ t: 'start' });
    } else if (m.t === 'ready') {
      onRunner?.(runner);
    } else if (m.t === 'out') {
      const p = pending.current.get(m.id);
      if (!p) return;
      pending.current.delete(m.id);
      clearTimeout(p.timer);
      const out = {};
      for (const [name, t] of Object.entries(m.outputs))
        out[name] = { dims: t.dims, data: b64ToFloat32(t.b64) };
      p.resolve(out);
    } else if (m.t === 'error') {
      const p = m.id && pending.current.get(m.id);
      if (p) {
        pending.current.delete(m.id);
        clearTimeout(p.timer);
        p.reject(new Error(m.message));
      } else onError?.(m.message);
    }
  }

  useEffect(
    () => () => {
      alive.current = false;
      for (const p of pending.current.values()) clearTimeout(p.timer);
    },
    [],
  );

  return (
    <View pointerEvents="none" style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}>
      <WebView
        ref={web}
        testID="face-runtime"
        originWhitelist={['about:*']}
        source={{ html: FACE_RUNTIME_HTML, baseUrl: 'https://viajecito.invalid/' }}
        javaScriptEnabled
        domStorageEnabled={false}
        allowFileAccess={false}
        onShouldStartLoadWithRequest={(r) =>
          r.url.startsWith('about:') || r.url.startsWith('https://viajecito.invalid')
        }
        onMessage={onMessage}
        onError={(e) => onError?.(`WEBVIEW:${e.nativeEvent?.description}`)}
      />
    </View>
  );
}
