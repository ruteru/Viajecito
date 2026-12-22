const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// the face models and the WebAssembly runtime are bundled as plain files
for (const ext of ['onnx', 'wasm', 'txt'])
  if (!config.resolver.assetExts.includes(ext)) config.resolver.assetExts.push(ext);
config.resolver.sourceExts = config.resolver.sourceExts.filter((e) => e !== 'wasm' && e !== 'txt');
module.exports = config;
