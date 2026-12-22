# Preguntas frecuentes

Respuestas cortas, con el documento que tiene el detalle. Todo describe el proyecto como está hoy: una versión pre-alfa.

- **El proyecto**: [¿Qué es?](#que-es-viajecito) · [¿De quién es?](#de-quien-es-viajecito-y-cuesta-algo) · [¿Puedo usarla hoy?](#puedo-usarla-hoy) · [¿Es legal?](#es-legal)
- **Seguridad**: [Si algo sale mal](#que-pasa-si-algo-sale-mal-durante-un-viaje) · [¿Quién es el conductor?](#como-se-que-el-conductor-es-quien-dice-ser) · [¿Quién verifica?](#quien-verifica-las-identidades) · [Menores](#pueden-usarla-menores)
- **Privacidad**: [¿Qué sale de mi teléfono?](#que-datos-salen-de-mi-telefono) · [Ubicación](#alguien-ve-mi-ubicacion) · [Cámara y ubicación](#por-que-pide-la-camara-y-mi-ubicacion)
- **Cómo funciona**: [Sin servidores](#como-puede-funcionar-sin-servidores) · [Relés](#que-es-un-rele-y-quien-los-maneja) · [Internet](#necesita-internet) · [Precio](#como-se-decide-el-precio)
- **Pagos**: [¿Cómo pago?](#como-pago) · [Comisión](#viajecito-cobra-comision) · [Si no pagan](#que-pasa-si-un-pasajero-no-paga) · [Pago por adelantado](#que-es-el-modelo-de-pago-por-adelantado)
- **Contribuir**: [Ayudar](#como-puedo-ayudar) · [Cobrar](#puedo-cobrar-por-contribuir) · [Falla de seguridad](#encontre-un-problema-de-seguridad)

## El proyecto

### ¿Qué es Viajecito?

Una app móvil para pedir y ofrecer viajes, pensada primero para Argentina (interfaz en español, patentes y documentos argentinos, números de emergencia 911, 144, 102 y 107). No tiene una empresa detrás ni un servidor que la haga andar: trabajan los teléfonos
de pasajeros y conductores. La seguridad de las personas va antes que las funciones, los plazos y la comodidad.

### ¿De quién es Viajecito y cuesta algo?

De nadie. El código tiene licencia MIT, no hay empresa ni fundación, ni token, ni publicidad, ni venta de datos. Quienes contribuyen no ganan dinero con el proyecto ni son dueños de ninguna parte. Nadie cobra comisión por un viaje. Mirá [Pagos](docs/payments.html).

### ¿Puedo usarla hoy?

No. Es **pre-alfa y no es segura para uso público**. No hay una versión pública, y la app se niega a propósito a conectar personas reales hasta que se cumplan las condiciones de lanzamiento: una revisión de seguridad independiente, una prueba cerrada con simulacros reales de SOS,
una revisión legal en Argentina, versiones firmadas y reproducibles, y más ([la lista completa](docs/safety-requirements.html#condiciones-para-el-lanzamiento-publico), en inglés). Existe una versión de desarrollo solo para quienes contribuyen, que corre con personas simuladas dentro del teléfono.

### ¿Es legal?

Todavía no lo revisó un abogado. Si la ley argentina (regulación del transporte, defensa del consumidor, derecho penal, protección de datos) alcanza a publicar software como este, y cómo, es una condición de lanzamiento (SAF-054), igual que la revisión legal del diseño de pagos (SAF-099). Hasta entonces no se ofrece al público.

## Seguridad

### ¿Qué pasa si algo sale mal durante un viaje?

- El **SOS** llama al 911 con un toque. Funciona sin conexión y nunca depende de un servidor, una cuenta ni una configuración remota.
- **"Avisar a mis contactos"** abre un mensaje ya armado para tus contactos de confianza (el teléfono te pide tocar enviar: Android y iOS no dejan que una app mande SMS sin que lo hagas vos).
- El **monitor del viaje** detecta un desvío de ruta, una parada larga, un silencio o un chequeo que no respondiste, y te avisa a vos y a tus contactos.
- Los datos del viaje en vivo van solo a **tus propios contactos de confianza**, nunca a nosotros. No podés viajar sin al menos uno.

No hay un equipo de soporte al que llamar: nadie maneja un servicio central. Tus contactos, la otra persona del viaje y los servicios de emergencia son la red de contención.

### ¿Cómo sé que el conductor es quien dice ser?

Antes de que nadie maneje, cada parte ve el **nombre y la foto** de la otra, tomados de su identidad verificada. La app además te pide comparar la foto con la persona que tenés enfrente, escribir la **patente** que ves en el auto (tiene que coincidir con la que declaró el conductor)
y decirle al conductor tu **PIN de viaje**. Si algo no coincide, el viaje no empieza. Una persona, un auto o una patente que no coinciden se pueden reportar, y a la próxima persona a la que le ofrezcan un viaje con esa cuenta se le avisa. Mirá [Reputación](../en/docs/reputation.html) (en inglés) y [Verificación de identidad](docs/kyc.html).

### ¿Quién verifica las identidades?

Nadie. No hay verificadores. Tu propio teléfono hace los controles (lee tu DNI con la cámara, deriva tu CUIL, busca tu número en un registro público oficial y compara tu cara en vivo con la foto del documento), y **vos firmás tu propia declaración** con tu propia clave.
El teléfono de la otra persona comprueba esa firma con criptografía. Lo que una máquina no puede probar lo corrigen las personas: un reporte de una persona equivocada se le muestra a la próxima persona a la que le ofrezcan un viaje con esa cuenta.
La lista honesta de ataques y de lo que queda sin resolver está en [Verificación de identidad](docs/kyc.html).

### ¿Pueden usarla menores?

La identidad verificada lleva la fecha en que la persona cumple 18, así que el control de mayoría de edad funciona sin que nadie vea una fecha de nacimiento. Un viaje cuya contraparte es menor de edad se bloquea (SAF-009).

## Privacidad

### ¿Qué datos salen de mi teléfono?

Los datos se dividen en cuatro clases, y por defecto se elige la más privada ([Clasificación de datos](docs/data-classification.html)):

| Clase           | Quién la tiene                | Ejemplos                                                                                                                                           |
| --------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Local**       | Solo tu teléfono              | Tu identidad verificada (datos del documento y foto, cifrados), tus contactos de confianza y sus números, tu PIN de viaje. Nunca sale del aparato. |
| **Par**         | Los dos teléfonos de un viaje | Nombres, patente, origen y destino exactos, ubicación en vivo, el registro firmado del viaje. Cifrado de punta a punta.                            |
| **Transitoria** | Nadie, durante minutos        | El pedido de viaje: una clave descartable y una zona de unos 5 km. Vence a los 120 segundos.                                                       |
| **Pública**     | Todos los teléfonos           | Qué versiones de la app son oficiales y los anuncios de relés. Firmados y diminutos.                                                               |

Tu número de documento y tu fecha de nacimiento nunca se comparten con la otra persona. Ve tu nombre, tu foto y si sos mayor de edad.

### ¿Alguien ve mi ubicación?

La otra persona del viaje ve tu ubicación en vivo durante el viaje, cifrada de punta a punta. Tus contactos de confianza la ven si la compartís. **Los teléfonos que retransmiten un viaje no pueden leerla.** Un relé solo ve metadatos:
tu dirección IP, las celdas de zona a las que entrás (unos 5,5 km), cuándo hablás y cuánto pesan los mensajes. Por eso te conectás a varios relés independientes a la vez. Mirá [Red](docs/network.html).

### ¿Por qué pide la cámara y mi ubicación?

La **cámara** verifica tu identidad (el DNI y un control de cara en vivo). La app no tiene acceso a la galería, así que no se puede ofrecer una foto vieja o editada. Tu **ubicación** sirve para encontrar conductores cerca y, durante un viaje, se comparte con la otra persona y con tus contactos.

## Cómo funciona

### ¿Cómo puede funcionar sin servidores?

Cada teléfono es un nodo: ayuda a retransmitir para otros y guarda un conjunto de datos públicos diminuto, mientras que los datos privados de cada viaje viven solo en los dos teléfonos involucrados. Como los teléfonos están detrás de las redes de las operadoras y el sistema
cierra las conexiones en segundo plano, se encuentran a través de pequeños ayudantes siempre encendidos llamados **relés**, que son reemplazables y no tienen ningún poder. Mirá [Arquitectura](docs/architecture.html) y [Protocolo](docs/protocol.html).

### ¿Qué es un relé y quién los maneja?

Un relé es un servidor que manejan voluntarios y que pasa bytes entre teléfonos. Solo ve metadatos, nunca el contenido, y no puede falsificar ni cambiar nada: todo lo privado va cifrado entre los dos teléfonos y las firmas delatan cualquier alteración. Cualquiera puede manejar uno;
un teléfono se conecta a tres a la vez, elegidos para que no haya dos del mismo operador. El detalle de lo que un relé puede y no puede hacer está en [Red](docs/network.html).

### ¿Necesita internet?

Sí: para encontrar gente, para hablar con ella y para los mapas. Las rutas se calculan **en el teléfono** con paquetes de calles de OpenStreetMap cuando los tiene; si no, puede consultar un servidor de rutas de OpenStreetMap (que entonces conoce el punto de partida y el destino, y lo podés desactivar en Seguridad).
El SOS no necesita internet más allá de una llamada común.

### ¿Cómo se decide el precio?

No hay una empresa que ponga tarifas. La app sugiere un índice a partir de la distancia y del precio local del combustible (datos abiertos del Estado), y el pasajero ofrece un precio ("Poné tu precio") dentro de límites. El conductor acepta, rechaza o contesta con otro. Los dos firman la tarifa acordada antes del viaje. Mirá [Precios](../en/docs/pricing.html) (en inglés).

## Pagos

### ¿Cómo pago?

Hoy el diseño tiene tres vías: efectivo, transferencia bancaria (alias, CBU o CVU) y, dentro de la app, un contrato de depósito sin dueño en una stablecoin. Elijas lo que elijas, la tarifa la acuerdan y la firman los dos antes del viaje, y un pago cuenta solo cuando quien lo recibe lo confirma.
Mirá [Pagos y disputas](docs/payments.html) y [Pagos dentro de la app](docs/defi-payments.html).

### ¿Viajecito cobra comisión?

No. Nadie en el proyecto guarda, mueve ni se queda con una parte del dinero de nadie. Guardar plata ajena convertiría al proyecto en un intermediario de pagos, algo regulado y justo lo que "nadie es dueño" excluye. El único costo que la app puede imponer es una tarifa de red, en la vía del depósito.

### ¿Qué pasa si un pasajero no paga?

Sin custodia no hay garantías, solo costos y decisiones. La tarifa está firmada, el pago lo confirma quien lo recibe, y cada conductor elige cuánto riesgo acepta (por ejemplo, pedir un pago adelantado o una seña antes del viaje). Si alguien no paga, un fallo queda en su reputación,
donde cualquiera que vaya a viajar con esa cuenta lo puede ver. Nadie puede suspender una cuenta.

### ¿Qué es el modelo de pago por adelantado?

Es la dirección decidida para el pago del pasajero, que la pantalla "Métodos de pago" ya anuncia: el pasajero paga el monto acordado en pesos **antes** del viaje; ese pago queda respaldado por un contrato en stablecoins; y al terminar el viaje el conductor cobra el mismo monto en pesos.
**Todavía no está construido** y depende de una revisión legal y de una auditoría del contrato. Lo que sigue abierto está escrito en [Pagos dentro de la app](docs/defi-payments.html#direccion-decidida-para-el-pago-del-pasajero-22-de-diciembre-de-2026).

## Contribuir

### ¿Cómo puedo ayudar?

Leé `CONTRIBUTING.md` en el [repositorio]({{REPO}}). En resumen: los requisitos de seguridad van primero, todo cambio de comportamiento necesita una prueba y todo lo que toque seguridad necesita una segunda revisión. Las personas de habla hispana que conocen el contexto local son especialmente bienvenidas.

### ¿Puedo cobrar por contribuir?

No. El proyecto es estrictamente sin fines de lucro: nadie cobra, nadie es dueño y no se pide ningún acuerdo de licencia de contribuyente (conservás los derechos de tu trabajo y lo licenciás bajo MIT).

### Encontré un problema de seguridad

**No** abras un issue público. Seguí [`SECURITY.md`]({{REPO}}/blob/main/SECURITY.md).
