/** All screen text of the app, Spanish (es-AR, voseo). Short sentences: people read this in a moving car. */

export const pesos = (n) =>
  `$ ${Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

/** "300 m", "1,2 km". Distances are rounded the way a driver reads them. */
export const distanceText = (m) =>
  m < 1000
    ? `${Math.max(10, Math.round(m / 10) * 10)} m`
    : `${(m / 1000).toFixed(1).replace('.', ',')} km`;
export const minutesText = (s) => `${Math.max(1, Math.round(s / 60))} min`;

const COMPASS = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'];
const ORDINAL = ['primera', 'segunda', 'tercera', 'cuarta', 'quinta', 'sexta'];
const TURN = {
  right: 'Doblá a la derecha',
  left: 'Doblá a la izquierda',
  'slight right': 'Doblá levemente a la derecha',
  'slight left': 'Doblá levemente a la izquierda',
  'sharp right': 'Doblá en ángulo cerrado a la derecha',
  'sharp left': 'Doblá en ángulo cerrado a la izquierda',
  uturn: 'Hacé un giro en U',
};
/** The sentence for a manoeuvre of the router (src/routing/instructions.js). */
export function navText(step) {
  if (!step) return '';
  const on = step.name ? ` en ${step.name}` : '';
  switch (step.type) {
    case 'depart': {
      const dir = COMPASS[Math.round((step.bearing ?? 0) / 45) % 8];
      return `Salí hacia el ${dir}${step.name ? ` por ${step.name}` : ''}`;
    }
    case 'turn':
      return `${TURN[step.modifier] ?? 'Doblá'}${on}`;
    case 'continue':
      return step.name ? `Seguí por ${step.name}` : 'Seguí derecho';
    case 'roundabout':
      return `En la rotonda, tomá la ${ORDINAL[step.exit - 1] ?? `${step.exit}.ª`} salida${step.name ? ` hacia ${step.name}` : ''}`;
    case 'arrive':
      return 'Llegaste a tu destino';
    default:
      return '';
  }
}

/** "Auto TOYOTA COROLLA" / "Moto HONDA CB 125", for the person who has to find the vehicle. */
export const vehicleText = (v) =>
  [v?.vehicleType === 2 ? 'Moto' : 'Auto', v?.make, v?.model].filter(Boolean).join(' ');

export const ui = {
  common: {
    continue: 'Continuar',
    back: 'Volver',
    cancel: 'Cancelar',
    save: 'Guardar',
    delete: 'Eliminar',
    add: 'Agregar',
    done: 'Listo',
    retry: 'Reintentar',
    close: 'Cerrar',
    soon: 'Próximamente',
    verified: 'Verificado',
    notVerified: 'Sin verificar',
    here: 'Mi ubicación',
    methods: { 1: 'Efectivo', 2: 'Transferencia', 3: 'Dólares digitales' },
    modes: { rider: 'Pasajero', driver: 'Conductor' },
  },

  lock: {
    welcomeTitle: 'Viajes seguros, de la comunidad',
    welcomeBody:
      'Viajecito no tiene dueños ni empresa detrás. Todas las personas están verificadas, y tus datos quedan cifrados en este teléfono.',
    welcomeStart: 'Empezar',
    createTitle: 'Creá tu PIN',
    createBody: 'Lo vas a usar cada vez que abras la app, para confirmar que sos vos.',
    confirmTitle: 'Repetí tu PIN',
    mismatch: 'Los PIN no coinciden. Probá de nuevo.',
    weak: 'Ese PIN es muy fácil de adivinar. Elegí otro.',
    unlockTitle: 'Confirmá que sos vos',
    unlockBody: 'Ingresá tu PIN para abrir Viajecito.',
    account: (name) => `Cuenta de ${name}`,
    notYou: 'Si no sos esta persona, no uses esta app.',
    wrong: (left) => `PIN incorrecto. Te quedan ${left} intentos antes de una espera.`,
    wait: (s) => `Demasiados intentos. Esperá ${s} s.`,
    biometric: 'Usar huella o rostro',
    biometricReason: 'Confirmá que sos vos para abrir Viajecito',
    reauthTitle: 'Confirmá otra vez que sos vos',
    reauthBody: 'Esta acción es sensible. Ingresá tu PIN.',
  },

  tabs: { home: 'Inicio', activity: 'Actividad', account: 'Cuenta' },

  home: {
    where: '¿A dónde vas?',
    searching: 'Buscando conductores cerca...',
    searchingBody:
      'Tu pedido solo muestra una zona de unos 5 km. Tu ubicación exacta se comparte recién con el conductor que elijas.',
    cancelSearch: 'Cancelar búsqueda',
    noDrivers: 'No encontramos conductores por ahora. Probá de nuevo en un momento.',
    noLocation: 'Activá la ubicación para pedir un viaje.',
    noNetwork:
      'Todavía no hay conductores en la red. Viajecito funciona entre teléfonos y necesita al menos un conductor cerca.',
    offers: 'Conductores disponibles',
    offersBody:
      'Elegí a quién viajar. Mirá el nombre, la foto, el vehículo y la patente: son los que vas a ver cuando llegue.',
    choose: 'Elegir',
    pickup: 'Retiro',
    dropoff: 'Destino',
    accepts: 'Acepta',
  },

  dest: {
    title: 'Elegí el destino',
    saved: 'Lugares guardados',
    none: 'Todavía no guardaste lugares.',
    manual: 'Ingresar coordenadas',
    name: 'Nombre del lugar',
    lat: 'Latitud (ej. -34.6037)',
    lng: 'Longitud (ej. -58.3816)',
    save: 'Guardar lugar',
    use: 'Ir a este lugar',
    invalid: 'Revisá el nombre y las coordenadas.',
    hint: 'Todavía no hay buscador de direcciones: un buscador necesitaría mandar lo que escribís a una empresa. Guardá tus lugares frecuentes o ingresá coordenadas.',
    current: 'Mi ubicación actual',
  },

  nav: {
    toPickup: 'Hacia el pasajero',
    toDropoff: 'Hacia el destino',
    offRoute: 'Te saliste de la ruta. Buscando otra...',
    arrived: 'Llegaste',
    remaining: (m, s) => `${distanceText(m)} · ${minutesText(s)}`,
    inDistance: (m) => `en ${distanceText(m)}`,
    noMap: 'No hay mapa de rutas descargado para esta zona. Seguí con tu navegación habitual.',
    attribution: 'Rutas con datos de © colaboradores de OpenStreetMap',
  },

  price: {
    title: 'Poné tu precio',
    car: 'Auto',
    moto: 'Moto',
    motoNote:
      'En moto viajás con casco, que debe llevar el conductor y tenés que llevar vos. Fijate que las motos de pasajeros estén permitidas donde estás.',
    edit: 'Escribir un monto',
    index: (p) => `Referencia ${p}`,
    distance: (km) => `${km} km aprox.`,
    routePending: 'Calculando la ruta por calles...',
    road: (km, min) => `${km} km por calles · ${min} min aprox.`,
    source: {
      DEFAULT: 'Estimado con el precio del combustible de tu zona.',
      BLEND: 'Estimado con el combustible y lo que pagaron otras personas de tu zona.',
      MARKET: 'Estimado con lo que pagaron otras personas de tu zona.',
    },
    fuelOld: 'Los precios de combustible que tenemos son viejos, el estimado puede no ser exacto.',
    noData:
      'Todavía no hay precios de combustible en este teléfono. Podés pedir el viaje igual: el conductor propone la tarifa.',
    judge: {
      LOW: (pct) => `${pct}% menos que la referencia: puede que nadie lo acepte.`,
      FAIR: () => 'Cerca de la referencia.',
      HIGH: (pct) => `${pct}% más que la referencia: más conductores van a querer tomarlo.`,
    },
    limit: {
      NOT_A_NUMBER: () => 'Escribí un monto en pesos.',
      TOO_LOW: (min) =>
        `No se puede ofrecer menos de ${min}: el conductor tiene que cubrir lo que cuesta el viaje.`,
      TOO_HIGH: (_min, max) => `El máximo que se puede ofrecer es ${max}.`,
    },
    driverAsks: 'Pide',
    youOffered: 'Ofreciste',
  },

  trip: {
    eta: (m, s) => `Llegás en ${minutesText(s)} · ${distanceText(m)}`,
    etaArrived: 'Estás llegando a destino',
    waitingFareTitle: 'Esperando la tarifa',
    waitingFareBody: 'El conductor va a proponer una tarifa. Nadie cobra comisión.',
    fareTitle: 'Tarifa propuesta',
    farePay: (m) => `Pagás con ${m.toLowerCase()}`,
    fareTimingPrepaid: 'Pago por adelantado',
    fareTimingArrival: 'Pago al llegar',
    fareDeposit: (d) => `Seña ahora: ${d}`,
    fareAccept: 'Aceptar tarifa',
    fareDecline: 'Rechazar y cancelar',
    transferTo: 'Transferí a',
    transferNote: 'Alias o CBU del conductor. El pago lo confirma el conductor al recibirlo.',
    paidIt: 'Ya transferí',
    needWallet: 'Pagar con dólares digitales todavía no está disponible.',
    pickupTitle: 'Verificá antes de subir',
    pickupWho: 'Tu conductor',
    pickupPlate: 'Patente del auto',
    pickupPlateInput: 'Patente que ves en el auto',
    pickupPin: 'Tu PIN de viaje',
    pickupPinBody: 'Decile este PIN al conductor. Si no lo conoce, no subas.',
    pickupCompare: 'Compará la foto y el nombre con la persona que tenés enfrente.',
    startTrip: 'Subir y comenzar viaje',
    startRefused: 'El viaje no puede comenzar',
    waitingStart: 'Esperando que el conductor confirme...',
    nameMismatch: 'El nombre del conductor no coincide con los datos del auto. No subas.',
    notAdult: 'La otra persona no es mayor de edad.',
    activeTitle: 'Viaje en curso',
    activeTo: 'Hacia',
    sos: 'SOS: LLAMAR AL 911',
    alertContacts: 'Avisar a mis contactos',
    share: 'Compartir mi viaje',
    end: 'Terminar viaje',
    confirmEnd: '¿Terminar el viaje ahora?',
    checkInTitle: '¿Estás bien?',
    checkInBody: 'Confirmá que estás bien. Si no respondés, avisamos a tus contactos.',
    imOk: 'Estoy bien',
    payLeft: 'Pago pendiente',
    payDone: 'Pago confirmado',
    claim: 'Avisar que ya pagué',
    confirmPay: 'Confirmar que recibí el pago',
    missingPay: 'No recibí el pago',
    finishedTitle: 'Viaje terminado',
    cancelledTitle: 'Viaje cancelado',
    cancelledBody: 'No se hizo ningún cobro. Podés pedir otro viaje.',
    incident: 'Este viaje quedó marcado como incidente.',
    unsettled: 'El viaje terminó con el pago pendiente.',
    backHome: 'Volver al inicio',
    receiptPaid: 'Pagado',
    receiptTotal: 'Total',
    callerName: 'Contacto',
    sosShared: 'Mensaje de emergencia listo para tus contactos.',
  },

  driver: {
    offline: 'Estás desconectado',
    offlineBody: 'Conectate para recibir pedidos de pasajeros verificados.',
    goOnline: 'Conectarme',
    goOffline: 'Desconectarme',
    online: 'Estás conectado',
    onlineBody: 'Esperando pedidos cerca tuyo...',
    request: 'Pedido nuevo',
    requestArea: 'Zona del pasajero (aprox. 5 km)',
    requestTrip: (vehicle, km) => `${vehicle === 2 ? 'Moto' : 'Auto'} · ${km} km aprox.`,
    requestOffer: (p) => `El pasajero ofrece ${p}`,
    requestNoOffer: 'El pasajero no puso precio: proponés la tarifa vos.',
    requestIndex: (p) => `Referencia ${p}`,
    takeOffer: (p) => `Aceptar ${p}`,
    counter: 'Pedir otro monto',
    agreedFare: (p) => `Precio acordado: ${p}`,
    offer: 'Ofrecerme',
    offered: 'Oferta enviada. Esperando al pasajero...',
    proposeTitle: 'Proponé la tarifa',
    amount: 'Tarifa en pesos',
    method: 'Forma de pago',
    deposit: 'Seña (opcional)',
    propose: 'Enviar tarifa',
    prepayRequired:
      'Pediste una parte de la tarifa por adelantado: para este viaje tiene que ser por transferencia, y la tenés que confirmar antes de subirlo.',
    waitingRider: 'Esperando que el pasajero acepte...',
    pickupTitle: 'Recibí al pasajero',
    pickupBody: 'Pedile el PIN de viaje al pasajero y escribilo acá.',
    riderPin: 'PIN del pasajero',
    submitPin: 'Confirmar PIN',
    pickupWho: 'Tu pasajero',
    prepaid: 'Esperando el pago por adelantado',
    notDriver: 'Todavía no sos conductor.',
    errors: {
      NOT_A_DRIVER: 'Tu verificación de conductor no está completa.',
      DOCS_EXPIRED: 'Tenés documentos vencidos. Renovalos en Cuenta para volver a conducir.',
      METHOD_NOT_ACCEPTED: 'No aceptás esa forma de pago. Cambialo en Cobros.',
      PAYTO_REQUIRED: 'Configurá tu alias o CBU en Cobros para recibir transferencias.',
      PREPAY_REQUIRED: 'A este pasajero hay que pedirle transferencia por adelantado.',
      DEFI_NOT_AVAILABLE: 'Los dólares digitales todavía no están disponibles.',
      INVALID_FARE: 'La tarifa no es válida.',
      GONE: 'El pedido ya no está disponible.',
      OFFER_TOO_LOW: 'Ese monto está por debajo del mínimo permitido.',
      OFFER_TOO_HIGH: 'Ese monto está por encima del máximo permitido.',
      OFFER_NOT_A_NUMBER: 'El monto no es válido.',
      FARE_DIFFERS_FROM_AGREED: 'La tarifa tiene que ser el precio acordado.',
    },
  },

  alerts: {
    1: 'Otras personas reportaron que quien se presentó con esta cuenta no era la persona verificada.',
    2: 'Otras personas reportaron que el vehículo de esta cuenta no coincidía con el que figura.',
    count: (n) => (n === 1 ? '1 persona lo reportó' : `${n} personas lo reportaron`),
    title: 'Cuenta con reportes',
    chooseAnyway: 'Elegir de todos modos',
    confirmTitle: 'Esta cuenta tiene reportes de suplantación',
    confirmBody:
      'Si seguís, al encontrarte con la persona comparás su cara con la foto verificada y la patente con el auto. Si algo no coincide, no subas y reportalo.',
    pickup:
      'Esta cuenta tiene reportes de suplantación. Comparás la cara con la foto verificada y la patente con el auto antes de subir: si algo no coincide, cancelá y reportalo.',
    report: 'Reportar suplantación',
    reportPerson: 'La persona no era la verificada',
    reportVehicle: 'El vehículo no era el que figura',
    reported: 'Reporte enviado. Gracias: ayuda a que otras personas viajen más seguras.',
    reportNote:
      'Un reporte solo es una advertencia para otras personas: no bloquea a nadie por sí solo.',
  },

  rideErrors: {
    ALERT_ACK_REQUIRED: 'Esa cuenta tiene reportes: confirmá que querés continuar.',
    GONE: 'Esa oferta ya no está disponible.',
    NEEDS_WALLET: 'Pagar con dólares digitales todavía no está disponible.',
    NO_FARE: 'Todavía no hay tarifa.',
    REFUSED: 'No se pudo aceptar la tarifa.',
    KYC_REQUIRED: 'Primero verificá tu identidad.',
    OFFER_TOO_LOW: 'Tu oferta está por debajo del mínimo permitido.',
    OFFER_TOO_HIGH: 'Tu oferta está por encima del máximo permitido.',
    NO_FUEL_DATA: 'Todavía no hay precios de combustible para calcular el precio.',
    FARE_ABOVE_AGREED:
      'La tarifa es mayor que el precio que elegiste. No la aceptes: cancelá el viaje.',
    default: 'No se pudo completar la acción.',
  },

  activity: {
    title: 'Actividad',
    empty: 'Todavía no hiciste viajes.',
    asRider: 'Viaje como pasajero',
    asDriver: 'Viaje como conductor',
    paid: 'Pagado',
    pending: 'Pago pendiente',
    incident: 'Incidente',
    ended: 'Terminado',
    cancelled: 'Cancelado',
    note: 'Solo se guarda un resumen en este teléfono. Nunca datos de identidad.',
  },

  docs: { licenseExpires: 'la licencia', vtvExpires: 'la VTV', insuranceExpires: 'el seguro' },
  docNames: { licenseExpires: 'Licencia', vtvExpires: 'VTV', insuranceExpires: 'Seguro' },

  account: {
    title: 'Cuenta',
    driverExpiredTitle: 'Tu perfil de conductor está en pausa',
    driverExpired: (list) =>
      `Venció ${list}. Renovalo para volver a conducir: tus datos de pasajero siguen igual.`,
    driverAttestationExpired:
      'La verificación de conductor venció. Renovala para volver a conducir.',
    driverSoon: (list) =>
      `Por vencer en menos de 30 días: ${list}. Renovalo a tiempo para no quedarte sin poder conducir.`,
    driverRenew: 'Renovar documentos de conductor',
    verifiedUntil: (d) => `Verificado hasta ${d}`,
    expiresSoon: (n) => `Tu verificación vence en ${n} días. Renovala para no quedarte afuera.`,
    mode: 'Modo',
    becomeDriver: 'Quiero ser conductor',
    becomeDriverBody:
      'Se verifica tu licencia profesional, tu vehículo y tu seguro. Primero tenés que estar verificado como pasajero.',
    driverVerified: 'Conductor verificado',
    switchedDriver: 'Ahora estás en modo conductor.',
    switchedRider: 'Ahora estás en modo pasajero.',
    sections: {
      identity: 'Identidad',
      paymentMethods: 'Métodos de pago',
      payouts: 'Cobros',
      vehicle: 'Vehículo y documentos',
      contacts: 'Contactos de confianza',
      security: 'Seguridad',
      network: 'Red',
    },
    sectionHint: {
      identity: 'Tu verificación y hasta cuándo vale',
      paymentMethods: 'Cómo pagás tus viajes',
      payouts: 'Cómo te pagan a vos',
      vehicle: 'Licencia, VTV, seguro y patente',
      contacts: 'Reciben tu viaje y tus alertas',
      security: 'PIN, huella y bloqueo automático',
      network: 'Con quién se conecta tu teléfono',
    },
    legal:
      'Viajecito es software libre y gratuito. No es una empresa de transporte, no presta el servicio ni garantiza a nadie. Cada persona decide por su cuenta si viaja o conduce. En una emergencia llamá al 911.',
    dev: 'Desarrollo',
    version: 'Versión',
  },

  identity: {
    title: 'Identidad',
    you: 'Tu identidad verificada',
    method: 'Cómo se verificó',
    methodValue: 'Controles automáticos en este teléfono, firmados por vos',
    until: 'Vigente hasta',
    photoNote:
      'Esta es la foto de tu verificación. Es tu foto de perfil y no se puede cambiar: solo cambia si te verificás de nuevo.',
    shared:
      'Antes de cada viaje, el conductor y el pasajero se muestran nombre y foto, cifrados de punta a punta. Nadie más los ve. Tu número de documento y tu fecha de nacimiento nunca se comparten.',
    renew: 'Renovar verificación',
    expired: 'Tu verificación venció',
    expiredBody: 'Para seguir usando Viajecito tenés que verificarte de nuevo.',
  },

  payMethods: {
    title: 'Métodos de pago',
    intro:
      'El viaje se paga antes de empezar, por el monto en pesos que acordás con el conductor. Nadie cobra comisión.',
    transfer: 'Transferencia',
    transferHint: 'Pagás el monto en pesos antes de subir.',
    card: 'Tarjeta',
    cardHint: 'Pagás el monto en pesos antes de subir.',
    digital: 'Dólares digitales',
    cash: 'Efectivo',
    cashHint:
      'Solo si el conductor lo acepta. No queda respaldado por el contrato, así que no se puede elegir como preferido.',
    backed:
      'Tu pago en pesos queda respaldado por un contrato en stablecoins. Cuando termina el viaje, el conductor cobra el mismo monto en pesos. El registro del pago no se pierde: lo conservan los nodos de la red, como en Bitcoin o Ethereum.',
    preferred: 'Preferido',
    noCollect: 'Como pasajero no cobrás. Para recibir pagos tenés que verificarte como conductor.',
  },

  payouts: {
    title: 'Cobros',
    intro: 'Cómo te pagan los pasajeros. Esta sección es solo para conductores verificados.',
    accepted: 'Formas de pago que aceptás',
    payTo: 'Alias o CBU/CVU para transferencias',
    payToHint:
      'Se le muestra al pasajero cuando acordás una transferencia. No queda en el registro del viaje.',
    prepay: 'Pago adelantado',
    prepayHint:
      'Porcentaje de la tarifa que cada pasajero debe transferirte antes de subir (0 = nada por adelantado). Si lo pedís, el viaje tiene que pagarse por transferencia.',
    invalidPayTo: 'Poné un alias (6 a 40 caracteres) o un CBU/CVU de 22 dígitos.',
    saved: 'Guardado',
    lastOne: 'Tenés que aceptar al menos una forma de pago.',
    digital: 'Dólares digitales: próximamente',
  },

  contacts: {
    title: 'Contactos de confianza',
    intro: 'Reciben los datos de tu viaje y tus alertas. No podés viajar sin al menos uno.',
    name: 'Nombre',
    phone: 'Teléfono (+54911...)',
    empty: 'Todavía no agregaste contactos.',
    invalid: 'Revisá el nombre y el teléfono.',
  },

  network: {
    title: 'Red',
    intro:
      'La red de Viajecito: no hay servidores. Tu teléfono se conecta a varios relés independientes, que solo pasan bytes cifrados.',
    pinned: 'Relés que fijaste',
    endpoint: 'Dirección (wss://...)',
    operator: 'Clave del relé (64 caracteres, opcional)',
    status: 'Estado',
    connected: (n) => `${n} relés conectados`,
    none: 'Sin relés conectados',
    invalid: 'Solo se aceptan direcciones wss:// públicas.',
    devName: 'Ambiente de desarrollo',
    devHint:
      'Esta versión de desarrollo está desconectada de la red y de cualquier otro teléfono: los conductores y pasajeros son simulados dentro del teléfono.',
  },

  security: {
    onlineRoutes: 'Calcular rutas por internet',
    onlineRoutesHint:
      'Para ver la ruta y el tiempo se le pregunta a un servidor de rutas de OpenStreetMap, que conoce el punto de partida y el destino. Si lo desactivás, solo hay ruta si el teléfono tiene un mapa de rutas guardado.',
    title: 'Seguridad',
    changePin: 'Cambiar PIN',
    oldPin: 'PIN actual',
    newPin: 'PIN nuevo',
    pinChanged: 'PIN cambiado',
    biometrics: 'Huella o rostro',
    biometricsHint: 'Para abrir la app más rápido. El PIN sigue siendo la base.',
    biometricsNone: 'Este teléfono no tiene huella o rostro configurados.',
    autoLock: 'Bloqueo automático',
    autoLockHint: 'Pide el PIN de nuevo si salís de la app por más de este tiempo.',
    seconds: { 15: '15 segundos', 60: '1 minuto', 300: '5 minutos', 900: '15 minutos' },
    lockNow: 'Bloquear ahora',
  },

  kyc: {
    title: 'Verificá tu identidad',
    required: 'Primero tenés que verificar tu identidad.',
    stepNames: ['Inicio', 'Documento y cara', 'Verificación', 'Listo'],
    introTitle: 'Vamos a verificar tu identidad',
    introBody:
      'Se hace con la cámara de tu teléfono y lleva un par de minutos. Todas las personas que usan Viajecito están verificadas, también quienes manejan.',
    introSteps: [
      'Una foto del frente y otra del dorso de tu documento.',
      'Un video corto de tu cara.',
      'Verificamos todo automáticamente.',
    ],
    introPrivacy:
      'Lo hace tu teléfono: nadie más te verifica ni ve tu documento. Tus datos quedan cifrados en este teléfono. Para confirmar que existís consultamos un registro público oficial con tu número.',
    permNeeded:
      'Necesitamos la cámara para verificar tu identidad. Sin la cámara no se puede continuar.',
    permAsk: 'Dar permiso de cámara',
    permSettings: 'Abrir ajustes',
    permBlocked:
      'El permiso de cámara está bloqueado. Habilitalo desde los ajustes del teléfono y volvé.',
    validatingTitle: 'Verificando tus datos',
    validatingBody:
      'Estamos comparando lo que leímos de tu documento con los registros oficiales. Tarda unos segundos.',
    failTitle: 'No pudimos verificarte',
    fail: {
      NOT_FOUND:
        'No encontramos tus datos en el registro oficial, así que todavía no podemos verificarte con este método.',
      NAME: 'El nombre de tu documento no coincide con el del registro oficial.',
      UNAVAILABLE: 'No pudimos consultar el registro oficial. Revisá tu conexión y reintentá.',
      INVALID:
        'Los datos del documento no son válidos. Probá de nuevo con buena luz y con tu documento vigente.',
      MISMATCH:
        'El frente y el dorso no son del mismo documento, o no se leyeron bien. Volvé a empezar.',
      EXPIRED: 'El documento está vencido. Necesitás uno vigente.',
      OTHER_PERSON: 'Este documento es de otra persona. Para renovar tenés que usar el tuyo.',
      CLAIMS: 'Los datos no coincidieron. Probá de nuevo.',
    },
    retryChecks: 'Reintentar',
    restart: 'Volver a empezar',
    accept: 'Terminar verificación',
    useSample: 'Usar identidad de ejemplo (solo desarrollo)',
    doneTitle: 'Listo, ya estás verificado',
    doneBody: 'Ya podés pedir viajes.',
    done: 'Identidad verificada',
    drvTitle: 'Verificación de conductor',
    drvIntro:
      'Declarás tu vehículo, tu licencia, la VTV y el seguro, y probás con una selfie en vivo que la licencia es tuya. Nadie revisa los papeles: el pasajero los ve, mira el auto cuando llega, y un auto, una patente o una persona que no coinciden se reportan.',
    drvVehicleQuestion: '¿Con qué vehículo vas a manejar?',
    drvListCar: [
      'Licencia de conducir profesional (clase D)',
      'Marca, modelo y patente del auto',
      'VTV vigente',
      'Seguro vigente',
    ],
    drvListMoto: [
      'Licencia de conducir de moto (clase A)',
      'Marca, modelo y patente de la moto',
      'VTV o revisión técnica vigente',
      'Seguro vigente',
    ],
    make: 'Marca (ej. Toyota)',
    model: 'Modelo (ej. Corolla)',
    licenseClassMoto: 'Clase de licencia (A.1, A.2...)',
    drvStepNames: ['Vehículo', 'Documentos', 'Tu licencia', 'Listo'],
    drvDone: 'Listo, ya sos conductor',
    drvDoneBody:
      'Tu vehículo y tus documentos quedaron guardados en este teléfono. Podés cambiar entre pasajero y conductor cuando quieras desde Cuenta. Cuando venza un documento, el perfil de conductor se pausa hasta que lo actualices.',
    drvLicenceTitle: 'Tu licencia',
    drvLicenceOk:
      'La licencia es tuya: la foto coincide con tu cara y con tu verificación como pasajero.',
    drvLicenceBad: 'No pudimos comprobar que la licencia sea tuya. Probá de nuevo con buena luz.',
    drvDocsTitle: 'Tus documentos',
    plate: 'Patente (AB123CD o ABC123)',
    licenseClass: 'Clase de licencia (D1, D2...)',
    licenseExpires: 'Licencia vence (AAAA-MM-DD)',
    vtvExpires: 'VTV vence (AAAA-MM-DD)',
    insuranceExpires: 'Seguro vence (AAAA-MM-DD)',
    drvErrors: {
      LICENSE_CLASS: 'Se necesita licencia profesional clase D.',
      LICENSE_CLASS_MOTO: 'Se necesita licencia de moto clase A.',
      PLATE: 'La patente no tiene un formato válido para un auto (ej. AB123CD).',
      PLATE_MOTO: 'La patente no tiene un formato válido para una moto (ej. A123BCD).',
      MAKE: 'Escribí la marca del vehículo.',
      MODEL: 'Escribí el modelo del vehículo.',
      VEHICLE_TYPE: 'Elegí auto o moto.',
      LICENSE_EXPIRED: 'La licencia está vencida o la fecha no es válida.',
      VTV_EXPIRED: 'La VTV está vencida o la fecha no es válida.',
      INSURANCE_EXPIRED: 'El seguro está vencido o la fecha no es válida.',
    },
    needRider: 'Para ser conductor primero tenés que estar verificado como pasajero.',
  },

  face: {
    title: 'Tu cara',
    loadTitle: 'Preparando el reconocimiento facial',
    loadBody: 'Se hace en tu teléfono. Tus fotos no salen de acá.',
    loadError:
      'No se pudo preparar el reconocimiento facial. Los archivos del modelo pueden estar dañados o alterados.',
    hints: {
      turn: 'Listo el frente. Dale vuelta al documento y mostrá el dorso.',
      cardCut: 'Alejá un poco el documento: tiene que verse completo, con sus cuatro esquinas.',
      printed:
        'Todavía no leemos bien los datos impresos del frente. Buscá más luz, sin reflejos, y no lo muevas.',
      stillFront: 'Eso es el frente. Dale vuelta al documento y mostrá el dorso.',
      backSeen: 'Dorso detectado. Leyendo: mantenelo quieto, con buena luz y sin reflejos.',
      noCard: 'Mostrá el frente del documento a la cámara, completo y sin reflejos.',
      noMrz:
        'Todavía no leemos el dorso. Mantenelo quieto, con buena luz y sin reflejos, y mostrá las 3 líneas de letras de abajo.',
    },
    read: { front: 'frente', back: 'dorso', barcode: 'código' },
    noTextReader:
      'Esta versión de la app no puede leer el dorso del documento. Instalá la versión completa de Viajecito.',
    stages: {
      id: 'Paso 1 de 3: frente del documento',
      back: 'Paso 2 de 3: dorso del documento',
      selfie: 'Paso 3 de 3: tu cara',
    },
    idRetake: 'Sacar otra',
    idErrors: {
      NO_FACE: 'No encontramos tu foto en el documento. Acercate y evitá los reflejos.',
      TOO_SMALL: 'La foto del documento se ve muy chica. Acercá el teléfono.',
      MANY_FACES: 'Hay más de una cara. Sacá solo el documento.',
    },
    licenceMismatch: 'La foto de la licencia no parece ser tuya. Tiene que ser tu propia licencia.',
    enrolledMismatch: 'Tu cara no coincide con la de tu verificación como pasajero.',
    modes: {
      identity: {
        idTitle: 'Frente de tu documento',
        idBody:
          'Apoyá el documento sobre una superficie plana, con buena luz y sin reflejos, y que ocupe la pantalla. Se lee solo: no hace falta sacar foto.',
        backTitle: 'Dorso de tu documento',
        backBody:
          'Dalo vuelta y mostrá la parte de abajo, donde hay 3 líneas de letras y signos. Se lee solo.',
        barcodeTitle: 'Frente del documento, otra vez',
        barcodeBody:
          'Falta leer el código de barras. Mostrá el frente del documento de nuevo, sin moverlo.',
        selfieTitle: 'Tu cara, en vivo',
        selfieBody:
          'Vas a girar la cabeza en una secuencia al azar y después la pantalla va a cambiar de color. Así comprobamos que sos una persona y no una foto ni un video.',
      },
      licence: {
        idTitle: 'Foto de tu licencia de conducir',
        idBody:
          'Apoyá la licencia (el frente, donde está tu foto) sobre una superficie plana, con buena luz y sin reflejos. Después comprobamos que sos la persona de la licencia y la que ya verificamos.',
        selfieTitle: 'Prueba de vida',
        selfieBody:
          'Vas a girar la cabeza en una secuencia al azar y después la pantalla va a cambiar de color. Así comprobamos que sos vos, en persona.',
      },
      recheck: {
        idTitle: 'Confirmá que sos vos',
        idBody: 'Vamos a comparar tu cara con la foto de tu verificación.',
        idShoot: 'Continuar',
        selfieTitle: 'Confirmá que sos vos',
        selfieBody:
          'Vamos a comparar tu cara con la foto de tu verificación. Seguí las indicaciones.',
      },
    },
    selfieTitle: 'Prueba de vida',
    selfieBody:
      'Vas a girar la cabeza en una secuencia al azar y después la pantalla va a cambiar de color. Así comprobamos que sos una persona y no una foto ni un video.',
    selfieStart: 'Empezar',
    prompts: {
      FRONT: 'Mirá al frente',
      BACK: 'Volvé a mirar al frente',
      DONE: 'Listo',
    },
    turnTo: (side, i, n) =>
      `${i} de ${n}: ${{ LEFT: 'girá la cabeza hacia tu izquierda', RIGHT: 'girá la cabeza hacia tu derecha', UP: 'mirá hacia arriba', DOWN: 'mirá hacia abajo' }[side]}`,
    repeat: {
      LEFT: 'No llegamos a verlo. Repetí: girá la cabeza hacia tu izquierda, despacio y bien marcado.',
      RIGHT:
        'No llegamos a verlo. Repetí: girá la cabeza hacia tu derecha, despacio y bien marcado.',
      UP: 'No llegamos a verlo. Repetí: mirá hacia arriba, levantando bien la cabeza.',
      DOWN: 'No llegamos a verlo. Repetí: mirá hacia abajo, bajando bien la cabeza.',
      FRONT: 'Volvé a mirar al frente y quedate un momento así.',
    },
    gestureTo: (g, i, n) =>
      `Gesto ${i} de ${n}: ${{ EYES: 'cerrá los ojos y mantenelos cerrados un momento', SMILE: 'sonreí mostrando los dientes' }[g]}`,
    repeatGesture: {
      EYES: 'No lo vimos. Repetí: cerrá los ojos del todo, un momento.',
      SMILE: 'No lo vimos. Repetí: sonreí más amplio, mostrando los dientes.',
    },
    gestureTimeout:
      'No pudimos ver los gestos. Probá de nuevo con buena luz y la cara completa en pantalla.',
    portrait: 'Quedate quieto, mirando al frente',
    restart: 'Empezar de nuevo',
    light: 'Mirá al frente sin moverte: la pantalla va a cambiar de color',
    lightHold: 'Mirá al frente',
    noLight:
      'No vimos que la luz de la pantalla se refleje en tu cara. Probá en un lugar menos iluminado y con el brillo alto.',
    deviceRooted:
      'Este teléfono tiene acceso root. Por seguridad no se puede hacer la verificación automática acá: probá en otro teléfono.',
    deviceEmulator:
      'Esto parece un emulador. La verificación automática solo funciona en un teléfono real.',
    enrolledBad: 'No pudimos leer la foto guardada en tu credencial. Hay que verificarse de nuevo.',
    recheckTitle: 'Confirmá que sos vos',
    recheckBody: 'Vamos a comparar tu cara con la foto de tu verificación. Seguí las indicaciones.',
    left: 'tu izquierda',
    right: 'tu derecha',
    noFace: 'No te vemos bien. Acercate y buscá más luz.',
    analyzing: 'Comparando con la foto del documento...',
    checking: 'Revisando la luz y tu cara...',
    problems: {
      NO_FACE: 'No te vemos bien. Acercate, mirá a la cámara y buscá más luz.',
      MANY_FACES: 'Hay más de una cara en la imagen. Tiene que estar solo tu cara.',
      LIGHT_TOO_DARK: 'Hay muy poca luz. Buscá un lugar más iluminado y volvé a intentar.',
      LIGHT_TOO_BRIGHT:
        'Hay demasiada luz sobre tu cara. Alejate del reflejo o de la lámpara y volvé a intentar.',
      LIGHT_LOW_CONTRAST:
        'La luz es muy pareja o muy débil y no se distingue tu cara. Buscá una luz mejor, de frente.',
      LIGHT_GLARE: 'Hay reflejos fuertes en tu cara. Buscá una luz más suave y volvé a intentar.',
      LIGHT_BACKLIT:
        'Tenés una luz fuerte detrás (una ventana o una lámpara). Dala vuelta para que la luz te dé de frente.',
      SUNGLASSES: 'Sacate los anteojos de sol para hacer la verificación.',
      GLASSES: 'Sacate los anteojos para hacer la verificación.',
      MASK: 'Sacate el barbijo, la bufanda, los anteojos o lo que tengas sobre la cara.',
      EYES_CLOSED: 'Mantené los ojos abiertos mirando a la cámara.',
    },
    flat: 'Tu cara no mostró relieve al girar. Probá de nuevo girando bien la cabeza.',
    timeout:
      'No pudimos completar la prueba. Probá de nuevo con buena luz y la cara completa en pantalla.',
    ok: (score) => `La cara coincide con la del documento (puntaje ${score.toFixed(2)})`,
    bad: (score) => `La cara no coincide con la foto del documento (puntaje ${score.toFixed(2)}).`,
    swapped: 'La cara cambió durante la prueba.',
    spoof: (real) =>
      `Parece una foto o una pantalla, no una persona (puntaje ${real.toFixed(2)}). Probá de nuevo con tu cara real, sin mostrar otra imagen.`,
    retry: 'Reintentar',
    continue: 'Continuar',
    noPermission: 'Necesitamos la cámara para reconocer tu cara.',
  },

  settingsErrors: {
    default: 'No se pudo guardar. Revisá los datos.',
  },
};

/** Words for error codes that reach the user, with a safe fallback. */
// in a development build the raw code is added, so a failure on a phone can be read without a debugger
export const rideError = (code) =>
  `${ui.rideErrors[code] ?? ui.rideErrors.default}${__DEV__ && !ui.rideErrors[code] ? ` [${code}]` : ''}`;
