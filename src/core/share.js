/** Plain-text message that works over SMS/WhatsApp: no server, no account, no link shortener. */
export function buildShareMessage(info) {
  const lines = [
    `${info.riderName} está en un viaje (Viajecito).`,
    `Conductor/a: ${info.driverName}`,
    `Patente: ${info.plate.toUpperCase()}`,
  ];
  if (info.position) {
    lines.push(
      `Ubicación: https://www.openstreetmap.org/?mlat=${info.position.lat.toFixed(5)}&mlon=${info.position.lng.toFixed(5)}`,
    );
  }
  lines.push('Si no responde, llamá al 911.');
  return lines.join('\n');
}
export function buildSosMessage(info) {
  return (
    `🚨 EMERGENCIA: ${info.riderName} pidió ayuda durante un viaje.\n` + buildShareMessage(info)
  );
}
