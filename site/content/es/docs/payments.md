# Pagos y disputas sin intermediario

Resumen del documento [Payments and disputes](../../en/docs/payments.html) (en inglés).

## Principios

1. **Sin custodia y sin comisión.** Nadie en el proyecto guarda, mueve ni se queda con una parte del dinero de nadie. Pasajero y conductor arreglan directamente (efectivo o transferencia bancaria por alias, CBU o CVU) **o dentro de la app, con un contrato de depósito sin dueño** ([pagos dentro de la app](defi-payments.html)).
   Guardar plata ajena convertiría al proyecto en un intermediario de pagos, algo regulado y justo lo que "nadie es dueño" excluye.
2. **El acuerdo y su resultado no se pueden negar.** La tarifa se cofirma antes del viaje. Un pago cuenta como hecho solo cuando lo confirma **quien lo recibe**, en el registro firmado. Las fotos del auto se anotan por su hash. Nada de esto se puede editar ni negar después.
3. **Sin custodia no hay garantías, solo costos y decisiones.** El diseño encarece el abuso y deja que cada conductor elija cuánto riesgo acepta (pago adelantado, pasajeros verificados). No puede obligar a nadie a pagar.
4. **La sanción es la reputación, no una lista negra.** Nadie puede suspender una cuenta. Un fallo es un documento firmado que va a la reputación de quien debe, donde cualquiera que vaya a viajar con esa cuenta lo puede ver.

## El flujo

| Paso | Quién                  | Qué queda firmado en el registro de los dos teléfonos                                                                                                  |
| ---- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | conductor              | `FARE`: monto en pesos enteros, método (efectivo, transferencia o depósito en stablecoin), cuándo (al llegar o **adelantado**) y una **seña** opcional |
| 2    | pasajero               | `FARE_OK`: acepta exactamente eso. **Un viaje no puede empezar sin esto** (control `FARE_NOT_AGREED`). Una propuesta cambiada cancela la aceptación    |
| 3    | los dos                | `EVIDENCE` opcional: el SHA-256 de las fotos del auto antes del viaje. Las fotos quedan en los teléfonos                                               |
| 4    | pasajero (adelantado)  | `PAY_CLAIM`: "transferí", con el número de operación guardado **solo como hash**                                                                       |
| 5    | conductor (adelantado) | `PAY_OK`: "recibí X", comprobado en su propia app del banco. **Un viaje adelantado no puede empezar hasta que esto exista**                            |
| 6    | conductor              | al iniciar, decide su propia política de riesgo. Un rechazo es automático, firmado, y le dice al pasajero por qué                                      |

## Disputas

Los reclamos (`NO_SHOW`, `NON_PAYMENT`, daños y otros) se apoyan en el registro firmado del viaje, que tiene más peso cuando se informan en el momento. Los resuelve un **panel de árbitros** elegido por sorteo determinístico (cada parte aplica sus penalizaciones), y el fallo firmado va a la reputación.
Los árbitros trabajan por buena voluntad: el protocolo no les paga, y ese es un problema de incentivos que el documento original discute con franqueza. La reputación se explica en [Reputation](../../en/docs/reputation.html) (en inglés).

Para los detalles de cada tipo de reclamo y la política de riesgo del conductor, leé el [documento original](../../en/docs/payments.html).
