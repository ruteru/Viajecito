# Pagos dentro de la app: ninguna empresa en el camino del dinero

Resumen del documento [In-app payments](../../en/docs/defi-payments.html) (en inglés).

> **Estado: el protocolo y el contrato de referencia están construidos y probados. No hay nada desplegado y no puede circular dinero real hasta que terminen la auditoría independiente (SAF-105) y la revisión legal (SAF-099).** Tampoco hay todavía billetera, cliente de cadena ni pantalla de pago.

## La regla

**Ninguna empresa está en el camino del dinero, gana con él ni es obligatoria para usar la app (PRJ-005).** Viajecito no integra, recomienda ni dirige a ningún exchange, rampa, procesador de pagos o custodio. Lo único que la app puede imponer son costos de red.
Consecuencia directa: **la app no convierte monedas.**

## Tres vías

| Vía                            | El pasajero paga con                      | El conductor cobra     | Costo                                                            | Protección                                                                               |
| ------------------------------ | ----------------------------------------- | ---------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **A. Pesos a pesos**           | transferencia bancaria (alias, CBU o CVU) | transferencia bancaria | Nada para la app; los bancos hacen la transferencia como siempre | Sin depósito. Política de riesgo del conductor: adelanto o pasajero verificado           |
| **B. Stablecoin a stablecoin** | stablecoin                                | stablecoin             | Solo la tarifa de red                                            | **Depósito en garantía**: los fondos se bloquean antes del viaje y se liberan por reglas |
| **C. Mixta**                   |                                           |                        | **La app no convierte**                                          | El conductor decide si acepta lo que el pasajero tiene                                   |

## El depósito, paso a paso

1. El conductor propone una tarifa en stablecoin con la **tasa acordada** (el contrato no tiene oráculo: la tasa vive dentro del acuerdo firmado), el monto exacto, su dirección de cobro, un **panel de 3 árbitros**, la ventana de disputa y un id de viaje aleatorio en la cadena.
2. El pasajero acepta y **bloquea** el monto exacto en el contrato.
3. El teléfono del conductor **verifica en la cadena** que el depósito tiene exactamente lo firmado. Solo entonces el viaje puede empezar.
4. Al subir, la billetera del pasajero firma el inicio. **Solo el pasajero puede producir esa firma**, así que un conductor no puede inventar un inicio. Si nunca llega, el pasajero cancela y recupera **todo**, sin panel ni espera.
5. Al terminar, el pasajero toca "todo bien" y el conductor cobra al instante. Si no hace nada, el conductor puede reclamar después de la ventana, pero **solo un viaje iniciado se puede reclamar**. Si el pasajero no está de acuerdo, disputa antes de que cierre la ventana.
6. En una disputa los fondos se congelan: dos de los tres árbitros firman un fallo. Si el panel nunca falla, a los 30 días cualquiera puede disparar una división neutral 50/50, para que los fondos nunca queden trabados para siempre.

## Dirección decidida para el pago del pasajero (22 de diciembre de 2026)

La pantalla "Métodos de pago" ya describe este modelo, y el método preferido es siempre uno que se **paga antes del viaje** (transferencia hoy, tarjeta más adelante; el efectivo no puede ser el preferido):

1. El pasajero paga el monto acordado **en pesos antes de que empiece el viaje**.
2. Ese pago queda **respaldado por un contrato en stablecoins**: un intercambio P2P entre miembros que cotiza en pesos y usa un creador de mercado automático (AMM) para la tasa.
3. Cuando termina el viaje, el conductor cobra **el mismo monto en pesos**.
4. El registro del pago no lo guarda el proyecto: lo conservan **los nodos de la red**, como en Bitcoin o Ethereum.

Nada de esto está construido; la pantalla solo lo anuncia. Qué cambia y qué sigue abierto:

- **Reemplaza** la postura anterior del documento ("no construir el intercambio entre miembros en la primera versión"). Esa postura esperaba la revisión legal (SAF-099), porque emparejar personas que cambian stablecoin por pesos es lo más cercano a la actividad regulada (PSAV). Esa revisión ahora es requisito también de este modelo.
- El tramo en pesos ocurre en un banco y la cadena no lo ve. Algo tiene que decidir que los pesos llegaron (quien vende confirmando en su banco, árbitros o una prueba de pago); el AMM fija el precio, no prueba la transferencia.
- Una tarjeta la procesa una empresa (un adquirente), lo que va contra PRJ-005 salvo que se encuentre un diseño sin ninguna empresa en el camino. Por eso la fila "Tarjeta" dice "Próximamente" y no se puede elegir.
- El contrato sigue siendo el de referencia, sin auditar (SAF-105). No hay nada desplegado.

## Quién sigue ganando algo

"Solo costos de red" es la meta, y conviene ser exactos: las tarifas de red las cobran los validadores (y, en una _rollup_, el operador de su secuenciador, hoy una sola empresa); el emisor de una stablecoin gana intereses sobre las reservas y **puede congelar una dirección**; los bancos llevan las transferencias como siempre.
Las decisiones de qué cadena y qué stablecoin usar, y cómo pagar el gas sin una empresa intermedia, quedan para quienes mantienen el proyecto; están en el [documento original](../../en/docs/defi-payments.html).
