/** The bundled model files. Imported only by the phone runtime (Metro serves .onnx, .wasm and .txt as assets, see metro.config.js). */
export const FACE_MODULES = {
  yunet: require('../../assets/face/yunet.onnx'),
  sface: require('../../assets/face/sface.onnx'),
  fasv2: require('../../assets/face/fasv2.onnx'),
  fasv1se: require('../../assets/face/fasv1se.onnx'),
  faceattr: require('../../assets/face/faceattr.onnx'),
  ortjs: require('../../assets/face/ort.js.txt'),
  ortwasm: require('../../assets/face/ort.wasm'),
};
