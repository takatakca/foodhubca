import { AsyncLocalStorage } from 'node:async_hooks';

/** A policy hold before an HTTP attempt is not a timeout or an uncertain Clover creation. */
export class ScreenCaptureBindingHold extends Error {
  constructor(message = 'L’affectation de l’écran ou du magasin a changé. Vérifiez la commande et la caisse d’origine avant de continuer. / The screen or store assignment changed. Review the original order and register before continuing.') {
    super(message);
    this.name = 'ScreenCaptureBindingHold';
  }
}

export type CloverDispatch = { url: string; method: string };
type BeforeDispatch = (dispatch: CloverDispatch) => Promise<void>;
const guards = new AsyncLocalStorage<BeforeDispatch | undefined>();

/** Scoped to one order's async work: concurrent captures never share a mutable global binding. */
export function withCloverDispatchGuard<T>(guard: BeforeDispatch | undefined, run: () => Promise<T>): Promise<T> {
  return guards.run(guard, run);
}

/** Called immediately before each transport attempt, including a retry after 429. */
export async function assertCloverDispatch(url: string, init: RequestInit): Promise<void> {
  await guards.getStore()?.({ url, method: String(init.method || 'GET').toUpperCase() });
}
