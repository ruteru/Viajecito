<div class="hero">

<img src="../assets/logo.png" alt="Logo de Viajecito" width="120" height="120">

# Viajecito

App de viajes sin servidores, pensada primero para Argentina. La seguridad de las personas va antes que todo.

</div>

> **Pre-alfa. No es segura para uso público.** No hay una versión pública, y la app se niega a propósito a conectar personas reales hasta que se cumplan
> las [condiciones de lanzamiento](docs/safety-requirements.html#condiciones-para-el-lanzamiento-publico). Una versión de desarrollo solo habla con personas simuladas dentro del teléfono.

## Qué es

Una app móvil de código abierto (React Native y Expo, JavaScript simple) para que pasajeros y conductores se encuentren **sin una empresa en el medio**.

<div class="cards">
<div class="card">

### Sin servidores

No hay un backend operado por nadie, ni una base de datos central, ni una cuenta en el servidor de alguien. Cada teléfono es un nodo; los datos privados de cada viaje viven solo en los dos teléfonos involucrados.

</div>
<div class="card">

### Nadie es dueño

Licencia MIT. Sin empresa, sin fundación, sin token, sin publicidad, sin venta de datos. Quienes contribuyen no ganan dinero con el proyecto ni son dueños de ninguna parte.

</div>
<div class="card">

### Sin comisión

Nadie guarda tu dinero ni se queda con una parte. Le pagás al conductor directamente, o dentro de la app con un contrato de depósito sin dueño (solo costos de red).

</div>
<div class="card">

### Seguridad primero

Ningún viaje empieza si no pasan todos los controles de seguridad. El SOS funciona sin conexión. Todas las personas están verificadas y cada una ve quién es la otra antes de subir.

</div>
</div>

## Cómo se ve

Capturas de una versión de desarrollo con personas inventadas ("Cosme Fulanito" y "Carlos Demo") y una posición fija.

<ul class="shots">
<li><figure><img src="../assets/screenshots/home.png" alt="Inicio" width="200"><figcaption>Inicio</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/price.png" alt="Pedir un viaje" width="200"><figcaption>Pedir un viaje</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/drivers.png" alt="Conductores disponibles" width="200"><figcaption>Conductores disponibles</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/boarding.png" alt="Verificar antes de subir" width="200"><figcaption>Verificar antes de subir</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/blocked.png" alt="El control de seguridad dice que no" width="200"><figcaption>El control de seguridad dice que no</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/trip.png" alt="Viaje en curso" width="200"><figcaption>Viaje en curso</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/payments.png" alt="Métodos de pago" width="200"><figcaption>Métodos de pago</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/contacts.png" alt="Contactos de confianza" width="200"><figcaption>Contactos de confianza</figcaption></figure></li>
</ul>

## Para seguir

- [Preguntas frecuentes](faq.html): qué es, cómo funcionan la seguridad, la privacidad y los pagos, y qué falta.
- [Documentación técnica](docs.html): arquitectura, protocolo, red, identidad, pagos y lanzamientos.
- [Código fuente]({{REPO}}) y [cómo contribuir]({{REPO}}/blob/main/CONTRIBUTING.md). ¿Encontraste una vulnerabilidad o un agujero de seguridad? No abras un issue público: leé [SECURITY.md]({{REPO}}/blob/main/SECURITY.md).
