# Documentación técnica

La documentación completa del proyecto está en inglés: son los documentos del repositorio (`docs/`), publicados tal cual, así que lo que leés ahí es lo que los mantenedores revisan en cada pull request.
Acá hay **resúmenes en español** de los documentos principales, con un vínculo a la versión completa en inglés al final de cada uno.

## Para empezar

| Resumen                                                     | Qué responde                                                                                                      |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| [Arquitectura y modelo de amenazas](docs/architecture.html) | Los principios, los componentes y de qué protege (y de qué no) el diseño.                                         |
| [Requisitos de seguridad](docs/safety-requirements.html)    | La lista numerada (SAF-xxx) de lo que la app debe hacer y las condiciones antes de cualquier lanzamiento público. |
| [Protocolo](docs/protocol.html)                             | El saludo entre teléfonos, las sesiones cifradas del viaje, el registro firmado y la malla.                       |
| [Clasificación de datos](docs/data-classification.html)     | Qué datos quedan en un teléfono, cuáles van a dos y cuáles tiene cada teléfono.                                   |

## Identidad, red y dinero

| Resumen                                           | Qué responde                                                                             |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [Verificación de identidad (KYC)](docs/kyc.html)  | Cómo se verifica una persona con la cámara, sin verificadores, y qué aprende cada parte. |
| [Red](docs/network.html)                          | Cómo se encuentran los teléfonos, qué son los relés y qué pueden y no pueden ver.        |
| [Pagos y disputas](docs/payments.html)            | Tarifas, señas, reclamos, árbitros y por qué no hay garantías sin custodia.              |
| [Pagos dentro de la app](docs/defi-payments.html) | El contrato de depósito sin dueño y la dirección decidida para el pago del pasajero.     |

## Publicación

| Resumen                                                    | Qué responde                                                                           |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [Lanzamientos y registro de versiones](docs/releases.html) | Por qué solo las versiones oficiales pueden usar la red y cómo se publica una versión. |

## Solo en inglés

Estos documentos todavía no tienen resumen en español; los vínculos llevan a la versión completa.

- [Reputación](../en/docs/reputation.html): recibos cofirmados, qué significa "inmutable" acá, granjas de viajes y reportes de suplantación.
- [Precios](../en/docs/pricing.html): el índice de precio por distancia y combustible, y las ofertas "Poné tu precio".
- [Rutas y navegación](../en/docs/routing.html): mapas y navegación paso a paso en el teléfono, con paquetes de calles de OpenStreetMap.
- [La app](../en/docs/app.html): pantallas, registros y el logo.
- [Compilar y ejecutar](../en/docs/build.html): cómo correr una versión de desarrollo y sacar capturas con datos inventados.
