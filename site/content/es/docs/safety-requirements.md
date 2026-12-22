# Requisitos de seguridad: la seguridad de las personas primero

Resumen del documento [Safety requirements](../../en/docs/safety-requirements.html) (en inglés), que tiene la lista numerada completa con el estado de cada requisito.

Estos requisitos van antes que las funciones y valen para toda persona que contribuye y para todo cambio.

- **MUST** (debe): bloquea el lanzamiento. Si un MUST no se cumple, la app no sale al público.
- **SHOULD** (debería): se espera; saltearlo exige una razón escrita en el pull request.
- **Fallar cerrado:** cuando faltan datos, están mal formados o no se pueden comprobar, lo seguro es _bloquear_ (sin viaje, sin emparejamiento), nunca continuar.
- Cada requisito tiene un estado (implementado y probado, parcial, sin empezar) que se mantiene al día en el mismo pull request que lo cambia.

Como Viajecito no tiene operador, "la plataforma" no puede avalar a nadie: todo requisito se cumple con código en el teléfono de la persona más las personas de cada viaje y los contactos que cada una elige, nunca con una empresa.

## Qué cubren

| Sección                              | De qué se trata (ejemplos)                                                                                                                                                                                                                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **1. Identidad y vehículo**          | Credenciales del conductor firmadas con su propia clave para ese viaje; licencia profesional clase D, VTV y seguro vigentes; el pasajero ve las credenciales, el vehículo y la foto, y la patente se comprueba al subir.                                                                         |
| **2. Durante el viaje**              | Al menos un contacto de confianza antes del primer viaje (SAF-010); alerta si te desviás más de 300 m de la ruta; alerta por una parada de más de 3 minutos; chequeo periódico "¿Estás bien?"; alerta si no hay ubicación por 90 segundos; podés terminar el viaje cuando quieras sin penalidad. |
| **3. Emergencia**                    | El **SOS es un toque al 911**, con números fijos en el código y sin red, cuenta ni configuración remota (SAF-020); líneas 144, 102 y 107; el SOS prepara además una alerta con la última ubicación para tus contactos.                                                                           |
| **4. Privacidad**                    | Qué datos salen del teléfono y cuáles nunca (ver [Clasificación de datos](data-classification.html)).                                                                                                                                                                                            |
| **5. Abuso, confianza y reputación** | Reportes, advertencias firmadas y detección de patrones, sin que nadie pueda suspender una cuenta.                                                                                                                                                                                               |
| **5b a 5m**                          | Evidencia y responsabilidad, participación en la red, integridad de las versiones, pagos y disputas, depósito en stablecoin, verificación de identidad, red y descubrimiento, perfiles de la app, reputación, precios, rutas y la separación entre red real y versiones de desarrollo.           |

## Reglas del proyecto (no negociables)

- **PRJ-001:** sin comisiones, publicidad, tokens, ingresos por referidos ni planes pagos. En la app solo se paga mediante el depósito sin dueño (sin custodia y sin parte para nadie).
- **PRJ-002:** sin backend operado por nadie ni ningún punto único de control.
- **PRJ-003:** ninguna persona que contribuye es dueña del proyecto ni gana dinero con él. Las contribuciones son MIT.
- **PRJ-005:** ninguna empresa está en el camino del dinero, gana con él ni es obligatoria para usar la app. La app no convierte monedas.
- **PRJ-004:** los datos específicos de Argentina están aislados de la lógica, para poder sumar otros países.

## Condiciones para el lanzamiento público

La publicación al público (listado en tiendas, distribución de APK o IPA, anuncios a pasajeros y conductores) está **bloqueada** hasta que se cumplan todas estas:

- **SAF-050:** todos los MUST implementados y probados, incluidos los caminos de error.
- **SAF-051:** revisión de seguridad independiente del control de seguridad, la criptografía y el transporte.
- **SAF-052:** prueba cerrada con participantes informados y que consienten, incluidos simulacros reales de SOS en teléfonos reales.
- **SAF-053:** modelo de amenazas publicado (secuestro, acoso, suplantación, abuso de relés, chequeos bajo coacción) y revisado por gente de afuera.
- **SAF-054:** **revisión legal en Argentina** de distribuir este software (transporte, defensa del consumidor, derecho penal, protección de datos).
- **SAF-055:** revisión de los flujos de pasajero y conductor por una organización o especialista en violencia de género y seguridad personal.
- **SAF-056:** versiones firmadas y reproducibles; solo las oficiales usan el nombre Viajecito.
- **SAF-058:** atestación nativa de la plataforma implementada y probada en teléfonos Android y iOS reales.
- **SAF-059:** primera ceremonia de claves: al menos 3 firmantes independientes, claves sin conexión y simulacros de rotación y revocación.
- **SAF-099:** revisión legal en Argentina del diseño de pagos, disputas y sanciones (stablecoins y el régimen de PSAV de la Ley 27.739, UIF, protección de datos biométricos y otros).
- **SAF-105:** auditoría de seguridad independiente del contrato de depósito antes de cualquier despliegue que pueda guardar fondos reales.
- **SAF-057:** respuesta a incidentes documentada: cómo desactiva el voluntariado una versión insegura.

Hasta que cada condición esté cumplida, las versiones se rotulan **pre-alfa, no para uso público**, y la app no conecta personas reales.
