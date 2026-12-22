# Protocolo

Resumen del documento [Protocol](../../en/docs/protocol.html) (en inglés). Está implementado en `src/p2p/`, en JavaScript simple, solo con criptografía de la biblioteca `@noble` (Ed25519, X25519, HKDF-SHA256, ChaCha20-Poly1305, SHA-256).

## Cada teléfono es un nodo

No hay backend. Cada teléfono es la única autoridad sobre sus claves y datos de viaje, y todos ayudan a los demás. La red mínima son dos teléfonos en contacto directo; más teléfonos agregan caminos, relés y copias de datos públicos.

- **Con menos de dos teléfonos vivos no pasa nada.** Un viaje existe después de un saludo de 3 mensajes. Si la otra parte se queda en silencio, la sesión se detiene (`PEER_LOST`, marcado como incidente) en vez de seguir sola.
- Los **transportes** son tuberías de bytes entre vecinos, sin confianza y reemplazables. El **enrutador de malla** los convierte en una red de varios saltos.

## Admisión de versiones: lo primero

Antes de cualquier otra cosa, los teléfonos prueban qué versión de la app corren ([Lanzamientos](releases.html)). Un teléfono cuya propia versión no está permitida no hace nada: no retransmite, no pide, no ofrece.
La prueba va atada a quien la verifica y a quien la presenta, así que una prueba retransmitida por un intermediario falla. Las versiones modificadas quedan afuera de la red.

## El saludo del viaje

| #   | Mensaje           | Quién a quién                      | Qué lleva                                                                                                                                                                                       |
| --- | ----------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `REQUEST` (110 B) | pasajero, difundido hasta 4 saltos | clave descartable del viaje, celda de zona de unos 5 km, hora, tipo de vehículo, km, precio ofrecido, firma. **Sin identidad ni ubicación exacta.** Vale 120 s.                                 |
| 2   | `OFFER`           | conductor a pasajero (sellado)     | **solo la prueba de versión del conductor.** Nada personal.                                                                                                                                     |
| 3   | `VERIFY`          | pasajero a conductor (sellado)     | **solo la prueba de versión del pasajero**, enviada después de verificar la del conductor.                                                                                                      |
| 4   | `CREDS`           | conductor a pasajero (sellado)     | clave de identidad, nombre, patente, vehículo, clase de licencia, vencimientos y precio pedido, **todo firmado con la clave del conductor**. Solo después de verificar la versión del pasajero. |
| 5   | `ACCEPT`          | pasajero a conductor (sellado)     | clave de identidad, firma atada a este viaje, y origen y destino **exactos**.                                                                                                                   |

Si una prueba de versión falla, esa parte manda un `DENY` firmado y el intercambio termina ahí: **ninguna credencial, identidad ni ubicación sale del teléfono que rechaza.** Las ubicaciones exactas se revelan solo al conductor que el pasajero aceptó, y los números de teléfono nunca viajan por la red.

## Durante el viaje

Las actualizaciones de ubicación pesan unos 40 bytes y van cifradas de punta a punta, con una clave por dirección. Ambos teléfonos van armando un **registro firmado y encadenado por hashes**: nadie puede editarlo ni negarlo después, y guarda la identidad solo como compromisos.

## La malla

Un pedido de viaje se difunde hasta 4 saltos y vence a los 120 segundos. Las respuestas privadas siguen el **circuito** aprendido del pedido: los teléfonos intermedios retransmiten a ciegas y solo recuerdan "id del viaje a dos vecinos" por un rato. Los datos públicos se replican por difusión de inventarios. La falta de tramas durante 45 segundos marca la pérdida de la otra parte.

Para los tamaños exactos, los casos de error y las decisiones abiertas, leé el [documento original](../../en/docs/protocol.html).
