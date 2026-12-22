/**
 * The page that runs inside the WebView: ONNX Runtime Web (WebAssembly) and the two models. It has no network: the content security policy
 * allows no connection to any host (only data: URIs, which are not connections), and every byte it uses is sent in by the app, which checks the SHA-256 of each file against the pinned value
 * before anything is executed. It only runs tensors; every decision stays in the app.
 *
 * Messages from the app: {t:'chunk', name, i, n, b64}  {t:'end', name}  {t:'start'}  {t:'run', id, model, inputs}
 * Messages to the app:   {t:'page'}  {t:'hash', name, sha256}  {t:'ready'}  {t:'out', id, outputs}  {t:'error', id?, message}
 */
export const FACE_RUNTIME_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src data:">
</head><body><script>
(function () {
  var parts = {}, files = {}, sessions = {}, ort = null;
  function post(o) { window.ReactNativeWebView.postMessage(JSON.stringify(o)); }
  function b64ToBytes(s) {
    var bin = atob(s), n = bin.length, u = new Uint8Array(n);
    for (var i = 0; i < n; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function bytesToB64(u) {
    var s = '', CH = 0x8000;
    for (var i = 0; i < u.length; i += CH) s += String.fromCharCode.apply(null, u.subarray(i, i + CH));
    return btoa(s);
  }
  function hex(buf) {
    var a = new Uint8Array(buf), s = '';
    for (var i = 0; i < a.length; i++) s += (a[i] < 16 ? '0' : '') + a[i].toString(16);
    return s;
  }
  async function finish(name) {
    var chunks = parts[name], total = 0, i;
    for (i = 0; i < chunks.length; i++) total += chunks[i].length;
    var all = new Uint8Array(total), o = 0;
    for (i = 0; i < chunks.length; i++) { all.set(chunks[i], o); o += chunks[i].length; }
    parts[name] = null;
    files[name] = all;
    post({ t: 'hash', name: name, sha256: hex(await crypto.subtle.digest('SHA-256', all)) });
  }
  async function start() {
    // the bundle starts with "use strict", so its var ort stays inside the eval: it is handed out explicitly
    (0, eval)(new TextDecoder().decode(files.ortjs) + String.fromCharCode(10) + ';window.ort = ort;');
    ort = window.ort;
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = true;
    ort.env.wasm.proxy = false;
    // ort 1.17 has no option to hand over the wasm bytes, and it would fetch them (the page has no network). A data URI is read in place: the policy allows data: only, which is not a connection to anything.
    ort.env.wasm.wasmPaths = {
      'ort-wasm-simd.wasm': 'data:application/octet-stream;base64,' + bytesToB64(files.ortwasm),
    };
    var opts = { executionProviders: ['wasm'], logSeverityLevel: 3 };
    sessions.yunet = await ort.InferenceSession.create(files.yunet, opts);
    sessions.sface = await ort.InferenceSession.create(files.sface, opts);
    sessions.fasv2 = await ort.InferenceSession.create(files.fasv2, opts);
    sessions.fasv1se = await ort.InferenceSession.create(files.fasv1se, opts);
    sessions.faceattr = await ort.InferenceSession.create(files.faceattr, opts);
    post({ t: 'ready' });
  }
  async function run(m) {
    var feeds = {};
    for (var k in m.inputs) {
      var u8 = b64ToBytes(m.inputs[k].b64);
      var sc = m.inputs[k].scale || 1;
      feeds[k] = new ort.Tensor('float32', Float32Array.from(u8, function (v) { return v * sc; }), m.inputs[k].dims);
    }
    var res = await sessions[m.model].run(feeds), out = {};
    for (var name in res) {
      var d = res[name].data;
      out[name] = { dims: res[name].dims, b64: bytesToB64(new Uint8Array(d.buffer, d.byteOffset, d.byteLength)) };
    }
    post({ t: 'out', id: m.id, outputs: out });
  }
  window.__recv = function (m) {
    try {
      if (m.t === 'chunk') { (parts[m.name] = parts[m.name] || [])[m.i] = b64ToBytes(m.b64); }
      else if (m.t === 'end') finish(m.name).catch(function (e) { post({ t: 'error', message: String(e) }); });
      else if (m.t === 'start') start().catch(function (e) { post({ t: 'error', message: 'start: ' + e }); });
      else if (m.t === 'run') run(m).catch(function (e) { post({ t: 'error', id: m.id, message: String(e) }); });
    } catch (e) { post({ t: 'error', message: String(e) }); }
  };
  post({ t: 'page' });
})();
</script></body></html>`;
