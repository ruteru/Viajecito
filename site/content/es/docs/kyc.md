# Verificación de identidad (KYC)

Resumen del documento [Identity verification](../../en/docs/kyc.html) (en inglés).

## La regla

1. **Nadie usa la red sin verificarse.** Un nodo ni siquiera se puede construir sin una identidad verificada, y deja de funcionar cuando esa verificación vence (dura un año; después se repiten los controles).
2. **Antes de que nadie maneje, cada parte vio y comprobó la identidad de la otra** (nombre y foto, y una prueba de que es mayor de edad). El control de inicio del pasajero y la aceptación del conductor se niegan si no.
3. **Solo los dos teléfonos pueden leerla.** Viaja dentro de la sesión cifrada de punta a punta del viaje, nunca en el registro compartido ni en ninguna capa replicada.

## Quién verifica: nadie, y todos

**No hay verificadores**: ninguna persona ni organización revisa documentos en nombre de otra, nadie avala a nadie, nadie puede suspender una cuenta y no hay una lista de verificadores de confianza que administrar. Viajecito no tiene una entidad legal, así que tampoco podría tener uno.
En su lugar hay dos capas:

1. **El teléfono controla y la persona firma su propia declaración.** La versión oficial de la app hace los controles automáticos: el código de barras del DNI, el CUIL, el registro público del BCRA y la cara en vivo contra la foto del documento. Solo si pasan todos, arma la credencial y firma una declaración con la clave de la propia persona.
2. **Las personas corrigen lo que una máquina no puede.** Una app no puede probar que quien tiene el teléfono es quien figura en el documento (un documento copiado y un parecido, un teléfono prestado), ni que una licencia, una VTV o un seguro sean genuinos. Por eso la persona del otro lado mira, en la vereda: la foto y el nombre, el vehículo y la patente.
   Si la persona, el auto o la patente no son los que se muestran, lo reporta, y la próxima persona a la que le ofrezcan un viaje con esa cuenta se entera.

Lo que **no** da, dicho claro:

- Es **más débil** que una persona revisando un documento original: una falsificación muy buena que engañe al código de barras, al registro y al control de cara pasa hasta que alguien la reporte.
- **Nadie revisa los papeles del conductor.** El conductor declara la clase de licencia, la VTV y el seguro; el teléfono solo comprueba que las fechas estén en el futuro y que la clase y la patente correspondan al tipo de vehículo.
- Un error le cuesta primero un viaje a alguien: un reporte solo puede venir después de un viaje que salió mal.

Es una decisión de quien mantiene el proyecto, y la revisión legal (SAF-054, SAF-099) tiene que mirarla.

## El flujo

1. La persona lee con la cámara el frente y el dorso del DNI; el teléfono deriva el CUIL y corre los controles automáticos; después corre el control de cara en vivo (giros de cabeza en orden aleatorio y una prueba de reflejo de luz).
2. Si todo pasó, la app arma la credencial **en el teléfono** y firma la declaración con la clave de la persona. Nada sale del teléfono.
3. Una vez aceptado un viaje, ambos teléfonos mandan un **paquete de identidad** (una divulgación selectiva más la declaración firmada) por la sesión cifrada. Cada parte lo verifica y anota `IDENTITY_OK` (un compromiso y nada más) en el registro compartido.
4. El viaje solo puede empezar cuando los dos lo hicieron.
5. Una vez por año se repiten los controles.

### Qué aprende cada parte

| Se le muestra a la contraparte                                                                                                                | No se muestra nunca (salvo que la persona elija) |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Apellido, nombres, la foto verificada y la fecha en que cumple 18 (así el control de mayoría de edad funciona **sin la fecha de nacimiento**) | Número de documento, fecha de nacimiento, sexo   |

## Controles que bloquean un viaje

- La declaración de la contraparte falta, venció o está firmada por **otra clave**: `IDENTITY_NOT_VERIFIED`.
- La contraparte es **menor de edad**: `COUNTERPART_NOT_ADULT` (SAF-009).
- El **nombre del conductor verificado no coincide con las credenciales del vehículo**: evita que una persona real maneje con papeles ajenos.
- La clase de licencia no corresponde al vehículo (D para auto, A para moto) o la patente no coincide con el auto.
- El conductor también rechaza, solo y con el motivo, a un pasajero que no pasa los mismos controles.

## Quién corrige un error

| Situación                                               | Qué pasa                                                                                                                    |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Llega alguien que no es el de la foto                   | La otra persona no sube (el PIN y la patente se siguen exigiendo) y reporta **la persona equivocada**.                      |
| El auto o la patente no son los declarados              | El control de inicio bloquea por la patente, y el reporte es **el vehículo equivocado**.                                    |
| Hay varios reportes independientes sobre la misma clave | Se publica una **advertencia** firmada para esa clave.                                                                      |
| Le ofrecen un viaje a la próxima persona con esa cuenta | Se le avisa, tiene que confirmar que quiere seguir, y compara ella misma la foto y el auto.                                 |
| El reporte era falso                                    | Un reporte solo es una advertencia para otros: no bloquea a nadie por sí solo, y quienes reportan siempre solos pesan poco. |

## Amenazas

| Amenaza                                    | Qué ayuda                                                                                                          | Lo que queda                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Documento falso                            | El código de barras, el CUIL y el registro deben coincidir, y la cara en vivo con el documento                     | Una buena falsificación pasa hasta que se reporte.                                      |
| Documento real de otra persona             | Cara en vivo con prueba de vida y anti-falsificación; la declaración se ata a la clave del dispositivo             | Un parecido o una máscara 3D no se detienen.                                            |
| Teléfono robado                            | Claves en almacenamiento seguro, PIN o biometría en cada apertura, nuevo control de cara antes de ponerse de turno | No está construido el flujo de re-verificación en un teléfono nuevo.                    |
| App modificada que se saltea los controles | Solo se admiten versiones oficiales, y en producción el hardware prueba la versión                                 | Un teléfono con root o una cámara interceptada se rechaza, pero no se excluye del todo. |
| Captura de pantalla de la foto o el nombre | No se puede evitar técnicamente                                                                                    | Solo se comparten los campos mínimos, nunca el número.                                  |

## Ley (Argentina)

La Ley 25.326 regula los datos personales. No menciona los datos biométricos y las fuentes discrepan sobre si la reglamentación los trata como sensibles: conviene tratar los rostros como sensibles igual. El proyecto no tiene **ninguna base de datos** y ninguna empresa guarda los datos:
quedan en el teléfono de la persona y se muestran a una contraparte por vez. Si todo esto está bien según la ley lo tiene que decir la revisión legal.

Para los ataques en detalle, lo construido y lo que no, leé el [documento original](../../en/docs/kyc.html).
