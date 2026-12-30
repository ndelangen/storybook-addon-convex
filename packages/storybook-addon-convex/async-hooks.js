// Node's AsyncLocalStorage on top of Zone.js, for convex-test inside a browser worker.
//
// convex-test keeps transactions, auth and component calls apart with AsyncLocalStorage.
// Browsers have no such thing yet (the TC39 AsyncContext proposal has not shipped), so this
// maps it onto Zone.js. Zone.js only follows promises it created, and a native `await` skips
// them, so the addon's Vite plugin lowers every async function that can run in the worker
// to generator code that goes through the global (zone-aware) Promise.
import 'zone.js';

const missingStore = Symbol('missing AsyncLocalStorage store');
let nextStorageId = 0;

export class AsyncLocalStorage {
  #key = `storybook-addon-convex.asyncLocalStorage.${nextStorageId++}`;

  getStore() {
    const store = Zone.current.get(this.#key);
    return store === missingStore ? undefined : store;
  }

  run(store, callback, ...args) {
    return this.#withStore(store, callback, args);
  }

  exit(callback, ...args) {
    return this.#withStore(missingStore, callback, args);
  }

  enterWith() {
    throw new Error('AsyncLocalStorage.enterWith is not supported in the Storybook Convex worker.');
  }

  #withStore(store, callback, args) {
    const zone = Zone.current.fork({ name: this.#key, properties: { [this.#key]: store } });
    return zone.run(callback, undefined, args);
  }
}

export default { AsyncLocalStorage };
