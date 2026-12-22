# Red

Resumen del documento [Network](../../en/docs/network.html) (en inglés): cómo se encuentran los teléfonos, qué los transporta y qué ve esa capa.

## ¿DNS? ¿Servidores comunes?

Ninguno como autoridad. La pregunta que decide es: **¿puede quien maneja la infraestructura decidir algo?** Nombrar una única raíz de DNS o un conjunto de servidores de una empresa como "la red" convertiría a ese operador en dueño. Pero un teléfono detrás de una operadora necesita algo siempre encendido donde encontrarse: el sistema cierra las
conexiones en segundo plano y la batería es chica, así que el P2P puro por internet no funciona en un teléfono. La respuesta es **infraestructura sin autoridad**: relés plurales, atados a una clave y reemplazables.

| Opción                                                       | Veredicto                                                                     |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| **DNS como directorio** de la red                            | Rechazado como autoridad. Se permite solo como _localizador_ de un relé.      |
| **Web 2.0**: servidores con cuentas, emparejamiento y estado | Rechazado: el operador tendría los datos y las decisiones.                    |
| **P2P puro** (DHT, perforación de NAT)                       | Solo no funciona en teléfonos, y una DHT igual necesita un punto de arranque. |
| **Relés plurales, atados a una clave y reemplazables**       | **Adoptado.**                                                                 |

## Por qué un relé no es "web 2.0"

Un operador de relé **no puede** leer un viaje, un nombre, una foto ni una ubicación (todo lo privado va cifrado de punta a punta entre los dos teléfonos), ni falsificar una identidad, una tarifa o un registro (lo detectan las firmas),
ni decidir quién puede usar la red (los teléfonos se verifican entre sí). **Sí** puede demorar o descartar tramas, y ver metadatos gruesos: por eso cada teléfono se conecta a varios relés independientes a la vez.

## Cómo encuentra un pasajero a un conductor

1. Los pedidos de viaje llevan una **celda de zona** de unos 5,5 km. El descubrimiento se organiza por celda, no por un directorio de personas.
2. Un **conductor de turno** entra a su celda y a las 8 vecinas como _oyente_. Un **pasajero** entra solo a su celda, como _llamador_.
3. El relé mantiene una sala por celda: un llamador ve a los oyentes de su celda, y **un oyente se entera de un llamador solo cuando este le habla**. Los pasajeros no se ven entre sí y los conductores no se inundan con la presencia de todos.
4. Los dos teléfonos hacen el saludo de admisión; el pedido se difunde a los vecinos admitidos, el conductor responde, y el resto del viaje (intercambio de identidad, tarifa, inicio) corre por la misma tubería, cifrado de punta a punta.

## De dónde salen las direcciones de los relés

Un relé se describe con `{ clave del operador, dirección }`: lo que se confía es la **clave**; la dirección es solo dónde mirar.

1. **Fijado por la persona.** Máxima prioridad.
2. **Compilado en la app** (`BOOTSTRAP_RELAYS`, hoy vacío porque todavía no hay relés reales). Forma parte del hash del código fuente, así que un fork no puede redirigir a quienes usan _esta_ red.
3. **Rumor.** Los operadores publican un anuncio firmado que los teléfonos replican entre sí; vence a los 30 días si no se renueva.
4. _No construido:_ un **código QR** de un amigo y el **descubrimiento local** por Bluetooth, Wi-Fi Direct o LAN, que además funciona sin internet.

El relé debe **demostrar que tiene la clave fijada** (firma el id del teléfono que se conecta), así que un dominio secuestrado o una respuesta de DNS envenenada pueden mandarte al servidor equivocado, pero no hacerse pasar por el correcto. Las direcciones deben ser `wss://`.

## Pluralidad y resistencia al aislamiento

Un teléfono se conecta a **tres relés a la vez**, elegidos para que no haya dos con la misma clave de operador ni el mismo dominio. Perder un relé no cuesta nada mientras otro llegue a la otra parte, y el perdido se reemplaza de inmediato.
Si no encuentra dos operadores independientes, el estado es `degraded` (degradado) y la interfaz debe decirlo: esa es la situación en la que una parte podría aislarte.

## Qué ve un relé y qué no

| Ve                                                                                                      | No ve                                                                                                             |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Tu dirección IP, la o las celdas a las que entrás, cuándo te conectás y hablás, el tamaño de las tramas | Nombres, fotos, datos del documento, ubicaciones durante el viaje, tarifas, pagos (todo cifrado de punta a punta) |

No es enrutamiento cebolla: tu IP es visible para los relés que usás. Lo que mitiga: los llamadores anuncian **una** celda, las nueve celdas de un oyente ocultan su cuadra exacta, los relés son plurales y nunca se manda nada que identifique sin cifrar.
Sin resolver: un observador de red que controle todos tus relés (una VPN o Tor ayudan y están fuera de nuestro alcance).

## Quién maneja relés

Cualquiera, con `npm run relay` detrás de un terminador TLS. Alcanza un servidor chico, porque el relé no hace criptografía más allá de una firma por conexión. Los operadores son voluntarios, cooperativas, universidades, municipios o asociaciones de conductores.
El protocolo no paga a nadie, así que **la disponibilidad depende de la buena voluntad**.

## Lo que no está construido

Descubrimiento local (Bluetooth, Wi-Fi Direct, mDNS), la mejora a conexión directa teléfono a teléfono (WebRTC), despertar a un conductor dormido (las notificaciones push pasan por Apple y Google, que serían empresas en el camino) y una DHT.
Las decisiones abiertas (quién maneja los primeros relés, si se aceptan nubes comerciales como anfitrionas) las toman quienes mantienen el proyecto; están en el [documento original](../../en/docs/network.html).
