/**
 * The BCRA "Central de Deudores" public API: given a CUIL, CUIT or CDI it returns the registered name (`denominacion`) together with the
 * person's credit situation. We use ONLY the name, to check that the CUIL and the name a person declares belong together.
 *
 * What this proves and what it does not:
 *  - It proves that a person with that CUIL and that name exists in the credit registry. It is a public lookup: anybody can ask it for any
 *    CUIL, so it does NOT prove that the person holding the phone is that person. That needs the face and the document.
 *  - It only covers people who appear in the registry (those with some credit relationship). A person with none gets "not found" and
 *    cannot be verified this way. That is a real limit, not an error to hide.
 *  - The answer includes the person's debts. They are never read, stored, logged or sent anywhere: only the name is taken from the reply.
 *  - Asking tells the BCRA (a state body) and anyone on the network path the CUIL being checked. HTTPS protects the content, not the fact.
 */
import { namesCompatible } from './fields';

export const BCRA_URL = 'https://api.bcra.gob.ar/centraldedeudores/v1.0/Deudas/';

/**
 * @param {string} cuil  11 digits, already validated
 * @param {{fetchFn:Function, timeoutMs?:number}} o
 * @returns {Promise<{status:'FOUND', denominacion:string} | {status:'NOT_FOUND'} | {status:'UNAVAILABLE', reason:string}>}
 */
export async function lookupBcra(cuil, { fetchFn, timeoutMs = 10_000 }) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    const res = await fetchFn(`${BCRA_URL}${cuil}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: ctl?.signal,
    });
    if (res.status === 404) return { status: 'NOT_FOUND' };
    if (!res.ok) return { status: 'UNAVAILABLE', reason: `HTTP_${res.status}` };
    const body = await res.json();
    const r = body?.results;
    // the identification in the answer must be the one we asked about
    if (String(r?.identificacion) !== cuil || typeof r?.denominacion !== 'string')
      return { status: 'UNAVAILABLE', reason: 'BAD_RESPONSE' };
    return { status: 'FOUND', denominacion: r.denominacion };
  } catch (e) {
    return { status: 'UNAVAILABLE', reason: e?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** BCRA lists `APELLIDO NOMBRES`. Order does not matter and fewer given names on one side are accepted, never a different person. */
export const bcraNameMatches = (denominacion, surname, givenNames) =>
  namesCompatible(denominacion, `${surname} ${givenNames}`);
