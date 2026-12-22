# Lanzamientos y registro de versiones

Resumen del documento [Releases and the build registry](../../en/docs/releases.html) (en inglés).

**Regla:** una versión de Viajecito puede usar la red solo si su número de versión y el hash de su código fuente figuran en un registro autorizado por un quórum de las claves de firma de la comunidad. Cualquier otra (no registrada, revocada, por debajo del piso seguro, más nueva que el registro que tenemos
o corriendo con un registro vencido) queda bloqueada **por el código, en la capa más baja**, y la persona ve por qué y cómo actualizar. No existe un "continuar de todos modos".

## Qué puede y qué no puede probar un hash

Un hash que la app declara sobre sí misma no prueba nada: un fork malicioso declara el hash oficial. Por eso hay dos niveles, que se mantienen separados:

| Nivel         | Qué es                                                                                                                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **DECLARADO** | El otro teléfono dice `(versión, hash del código)` y firma un desafío nuevo.                                                                                                                                              |
| **ATESTADO**  | La plataforma respalda a la app que corre: la _Key Attestation_ de Android o la _App Attest_ de iOS producen una cadena de certificados con raíz en Google o Apple que cualquier teléfono puede verificar _sin conexión_. |

En producción, `REQUIRE_ATTESTATION = true`. El registro, la lógica de admisión y las pruebas con plataforma simulada están hechos; **los proveedores nativos y la verificación de la cadena de certificados todavía no** (SAF-082). Hasta que lo estén, las versiones de producción las rechaza todo el mundo, a propósito, y esto es una condición de lanzamiento (SAF-058).
Aun con atestación, sube la vara pero no es absoluta (existen teléfonos con root y claves de atestación filtradas). Y la **verificación de identidad no depende de esto**: es una firma de la propia persona que comprueba criptográficamente el teléfono de la contraparte.

## El registro

Es una "foto" firmada de qué versiones son oficiales. Los cambios exigen un quórum de mayoría estricta (2 de 3 como mínimo; se recomienda 3 de 5 o más) con claves guardadas **sin conexión** por personas u organizaciones distintas.
Tiene número de secuencia creciente (para evitar volver atrás), vencimiento y detección de versiones contradictorias. Se distribuye por al menos dos canales independientes con las direcciones fijadas (GitHub Releases y este sitio, que es su espejo en GitHub Pages) más la difusión entre teléfonos;
**la autoridad sale de las firmas, nunca del lugar donde está alojado**: un espejo secuestrado puede ocultar el registro, pero no falsificarlo.

## Gobernanza: una tensión que hay que decidir a conciencia

"Nadie es dueño de Viajecito" frente a "los firmantes deciden qué versiones pueden entrar". Los firmantes son un centro de poder. Lo que lo mitiga: quórum por mayoría, firmantes diversos, cada cambio revisado en público, nada puede cambiar en silencio, y la licencia MIT: cualquiera puede hacer un fork
y correr su propia red (cambiando el nombre de red y trayendo sus propios firmantes). Lo que un fork no puede hacer es entrar a _esta_ red sin el quórum de la comunidad.

## Lo que esto no hace

- No vuelve confiable a un teléfono con root o comprometido: solo hace difícil hacerse pasar por una versión oficial.
- No puede obligar a nadie a actualizar: lo bloquea, no lo fuerza.
- La atestación de iOS prueba la identidad de la app, no la versión: falta otro mecanismo (problema abierto).

Para publicar una versión (el orden importa: primero se autoriza, después se compila), las claves y el detalle de cada nivel, leé el [documento original](../../en/docs/releases.html).
