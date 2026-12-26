/** No drivable route exists; answered with 422 instead of a server error. */
export class NoRouteError extends Error {
  constructor(message = 'Keine befahrbare Route gefunden.') {
    super(message);
  }
}
