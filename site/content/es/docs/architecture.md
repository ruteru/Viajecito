# Arquitectura y modelo de amenazas

Resumen del documento [Architecture and threat model](../../en/docs/architecture.html) (en inglés), que acompaña a los [requisitos de seguridad](safety-requirements.html).

## Principios

1. **Sin operador.** No hay un servidor nuestro, ni una base de datos nuestra, ni una clave de administrador. Si quienes mantienen el proyecto desaparecen, la red sigue funcionando (y el código es MIT).
2. **La lógica de seguridad es local y pura.** `src/core/` decide si un viaje puede empezar. No depende de la red ni de la interfaz.
3. **Nadie avala a nadie.** No hay verificadores: el teléfono hace los controles, la persona firma su propia declaración, y las personas de cada viaje (y, tras un reporte, la próxima persona a la que se le ofrezca un viaje con esa cuenta) corrigen lo que una máquina no puede probar.
4. **Fallar cerrado.** Si faltan datos, están mal formados o no se pueden comprobar, lo seguro es **bloquear**, nunca seguir.

## Componentes

| Componente           | Dónde                               | Qué hace                                                                                                                                |
| -------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Control de seguridad | `src/core/gate.js`                  | Función pura: todos los controles deben pasar para que un viaje empiece.                                                                |
| Monitor del viaje    | `src/core/monitor.js`, `geo.js`     | Desvío de ruta, parada larga, silencio, chequeo sin responder.                                                                          |
| PIN y patentes       | `src/core/pin.js`, `plate.js`       | PIN seguro, comparación en tiempo constante, formatos de patente argentinos.                                                            |
| Compartir y SOS      | `src/core/share.js`, `emergency.js` | Mensajes que funcionan por SMS común; números de emergencia fijos en el código.                                                         |
| Backend P2P          | `src/p2p/`                          | Identidad, saludo, sesiones cifradas del viaje, registro a prueba de alteraciones.                                                      |
| Red                  | `src/net/`                          | Relés con salas por celda de zona, un directorio de anuncios firmados, elección de relés independientes. Sin DNS como autoridad ni DHT. |
| Enrutador de malla   | `src/p2p/mesh.js`                   | Varios saltos: difusión acotada de pedidos, retransmisión ciega de circuitos, difusión de datos públicos.                               |
| Interfaz             | `src/ui/`, `App.jsx`                | Pantallas de React Native, textos es-AR.                                                                                                |

## Cada teléfono es un nodo

Un viaje solo existe mientras sus dos teléfonos están conectados. Cada teléfono es la única autoridad sobre sus claves y los datos de sus viajes, y además ayuda a los demás retransmitiendo y copiando un conjunto pequeño de datos públicos.
Lo que cada teléfono puede guardar y compartir está en [Clasificación de datos](data-classification.html); cómo hablan entre sí, en [Protocolo](protocol.html).

## Lo que el diseño no puede hacer

- No puede detener a un mal actor decidido: la verificación baja el riesgo, no lo elimina.
- Sin una parte central no hay "equipo de soporte": los contactos de confianza, las personas del viaje y los servicios de emergencia son la red de contención.
- Abrir un SMS a tus contactos requiere un toque tuyo.
- No puede garantizar la identidad, las intenciones ni la forma de manejar de nadie.

Para el modelo de amenazas completo (amenazas, mitigaciones y lo que queda), leé el [documento original](../../en/docs/architecture.html).
