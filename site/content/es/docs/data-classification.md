# Clasificación de datos: quién puede tener qué

Resumen del documento [Data classification](../../en/docs/data-classification.html) (en inglés).

Todo teléfono es un nodo, así que todo teléfono _podría_ guardar cualquier cosa. La regla que cuida a las personas es una separación estricta de los datos en cuatro clases. **Por defecto se elige la clase más privada**; pasar un dato a una clase más pública exige un pull request que lo justifique.

| Clase           | La tiene                                         | La puede leer     | Ejemplos                                                                                                                                                                                                                                                                                                                        | En la red                                                                  |
| --------------- | ------------------------------------------------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| **LOCAL**       | 1 teléfono                                       | ese teléfono      | **la credencial de identidad verificada** (datos del documento y foto, cifrados), la semilla de identidad, los contactos de confianza y sus números, el nombre del perfil, el PIN del viaje, las claves efímeras                                                                                                                | nunca sale del aparato                                                     |
| **PAR**         | exactamente 2 teléfonos (pasajero y conductor)   | esos 2 teléfonos  | nombre del conductor, patente, vehículo y fechas de documentos (firmados con su clave); clave de identidad del pasajero y origen y destino **exactos**; toda ubicación en vivo, PIN, SOS, chequeos y alertas; **nombre y foto de la contraparte**; el registro firmado del viaje, que guarda la identidad solo como compromisos | cifrado de punta a punta; **los demás teléfonos lo retransmiten a ciegas** |
| **TRANSITORIA** | nadie (los relés la guardan unos minutos)        | todos, por diseño | el pedido de viaje: clave descartable, celda de unos 5 km, hora. Los relés también guardan pistas de ruteo `id de viaje a vecino` por ≤ 15 min sin uso                                                                                                                                                                          | difundido ≤ 4 saltos, vence a los 120 s                                    |
| **PÚBLICA**     | **todos** los teléfonos (replicada por difusión) | todos             | el **registro firmado de versiones** (cuáles son oficiales) y los **anuncios de relés** (clave, dirección y región)                                                                                                                                                                                                             | firmada, diminuta, acotada                                                 |

## Qué ve un servidor relé

Los relés son servidores de voluntarios, no teléfonos que se retransmiten entre sí. Un relé ve los **metadatos** de quienes se conectan (dirección IP, celdas de zona a las que entran, cuándo hablan, tamaño de las tramas) y **nada del contenido**. El detalle y las mitigaciones están en [Red](network.html).

## Qué pueden aprender los teléfonos que retransmiten

Un teléfono que reenvía el viaje de otra persona ve un id de viaje opaco de 8 bytes, qué vecino mandó una trama y a qué vecino va, y el tamaño y el momento de las tramas. **No** puede leer el contenido, falsificar o alterar tramas sin que se note, ni conocer nombres, patentes, claves de identidad o ubicaciones.

Para la lista de control que hay que pasar antes de mover un dato a una clase más pública, leé el [documento original](../../en/docs/data-classification.html).
