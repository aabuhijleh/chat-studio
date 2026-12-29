import { useSyncExternalStore } from "react";

export interface Store<T> {
  get: () => T;
  set: (next: T | ((value: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createStore<T>(value: T): Store<T> {
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      const updated =
        typeof next === "function" ? (next as (value: T) => T)(value) : next;
      if (Object.is(updated, value)) return;
      value = updated;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** `select` must return the same reference while its part of the store is unchanged. */
export function useStore<T, S = T>(
  store: Store<T>,
  select: (value: T) => S = (value) => value as unknown as S,
): S {
  return useSyncExternalStore(store.subscribe, () => select(store.get()));
}

/** Many values by name. A listener hears only about its own one, so one change draws one row. */
export function createTable<T>() {
  const values = new Map<string, T>();
  const listeners = new Map<string, Set<() => void>>();
  const everything = new Set<() => void>();
  let version = 0;
  const tell = (id: string) => {
    version++;
    for (const listener of listeners.get(id) ?? []) listener();
    for (const listener of everything) listener();
  };
  return {
    get: (id: string) => values.get(id),
    all: () => values,
    version: () => version,
    set(id: string, value: T) {
      if (Object.is(values.get(id), value)) return;
      values.set(id, value);
      tell(id);
    },
    delete(id: string) {
      if (values.delete(id)) tell(id);
    },
    replace(next: Iterable<[string, T]>) {
      const before = [...values.keys()];
      values.clear();
      for (const [id, value] of next) values.set(id, value);
      version++;
      for (const id of new Set([...before, ...values.keys()]))
        for (const listener of listeners.get(id) ?? []) listener();
      for (const listener of everything) listener();
    },
    subscribe(id: string, listener: () => void) {
      const own = listeners.get(id) ?? new Set();
      own.add(listener);
      listeners.set(id, own);
      return () => {
        own.delete(listener);
        if (own.size === 0) listeners.delete(id);
      };
    },
    subscribeAll(listener: () => void) {
      everything.add(listener);
      return () => everything.delete(listener);
    },
  };
}
