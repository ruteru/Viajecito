/** Runs the face models in Node with the same ONNX Runtime Web (WebAssembly) engine the phone uses. For tests and tooling only; the app never imports it. */
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', 'assets', 'face');

async function nodeRunner() {
  const ort = require('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';
  const load = (f) =>
    ort.InferenceSession.create(fs.readFileSync(path.join(DIR, f)), {
      executionProviders: ['wasm'],
      logSeverityLevel: 3,
    });
  const sessions = {
    yunet: await load('yunet.onnx'),
    sface: await load('sface.onnx'),
    fasv2: await load('fasv2.onnx'),
    fasv1se: await load('fasv1se.onnx'),
    faceattr: await load('faceattr.onnx'),
  };
  return {
    async run(model, inputs) {
      const feeds = {};
      for (const [name, t] of Object.entries(inputs)) {
        const f32 =
          t.data instanceof Float32Array
            ? t.data
            : Float32Array.from(t.data, (v) => v * (t.scale ?? 1));
        feeds[name] = new ort.Tensor('float32', f32, t.dims);
      }
      const out = await sessions[model].run(feeds);
      const res = {};
      for (const [k, v] of Object.entries(out)) res[k] = { data: v.data, dims: v.dims };
      return res;
    },
  };
}

module.exports = { nodeRunner };
