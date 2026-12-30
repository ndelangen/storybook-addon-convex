import type { GenericDataModel, WithoutSystemFields } from 'convex/server';
import type { GenericId } from 'convex/values';

/** Stands in for the id of the seed row with this `$key`, until the worker inserts it. */
export type SeedRef = { readonly $seedRef: string };

export function ref(key: string): SeedRef {
  return { $seedRef: key };
}

export function isSeedRef(value: unknown): value is SeedRef {
  return typeof value === 'object' && value !== null && '$seedRef' in value;
}

/** A field that holds an id may hold a `ref()` instead. */
export type WithRefs<Value> =
  Value extends GenericId<string>
    ? Value | SeedRef
    : Value extends ArrayBuffer
      ? Value
      : Value extends (infer Item)[]
        ? WithRefs<Item>[]
        : Value extends object
          ? { [Key in keyof Value]: WithRefs<Value[Key]> }
          : Value;

export type SeedRow<DataModel extends GenericDataModel, Table extends keyof DataModel & string> = WithRefs<
  WithoutSystemFields<DataModel[Table]['document']>
> & { $key?: string };

/** Rows per table. Tables are inserted in the order written, rows in each table in order. */
export type SeedTables<DataModel extends GenericDataModel> = {
  [Table in keyof DataModel & string]?: SeedRow<DataModel, Table>[];
};

export type SeedDocument = { table: string; key?: string; value: Record<string, unknown> };

/** A story's database: the rows to insert, in insertion order. */
export type ConvexStoryDatabase = { documents: SeedDocument[] };

/**
 * Describe a story's database with typed rows.
 * A row with `$key` can be pointed at from any other row with `ref(key)`, in any order.
 */
export function seed<DataModel extends GenericDataModel>(tables: SeedTables<DataModel>): ConvexStoryDatabase {
  const documents: SeedDocument[] = [];
  for (const [table, rows] of Object.entries(tables)) {
    for (const row of (rows ?? []) as Array<Record<string, unknown>>) {
      const { $key, ...value } = row;
      documents.push({ table, key: typeof $key === 'string' ? $key : undefined, value });
    }
  }
  return { documents };
}

/** The row keys a value points at. */
export function referencedKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (isSeedRef(value)) {
    keys.add(value.$seedRef);
  } else if (Array.isArray(value)) {
    value.forEach((item) => referencedKeys(item, keys));
  } else if (typeof value === 'object' && value !== null && !(value instanceof ArrayBuffer)) {
    Object.values(value).forEach((item) => referencedKeys(item, keys));
  }
  return keys;
}

export function resolveRefs(value: unknown, ids: ReadonlyMap<string, string>): unknown {
  if (isSeedRef(value)) {
    const id = ids.get(value.$seedRef);
    if (!id) {
      throw new Error(`No seed row has $key "${value.$seedRef}".`);
    }
    return id;
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveRefs(item, ids));
  }
  if (typeof value === 'object' && value !== null && !(value instanceof ArrayBuffer)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveRefs(item, ids)]));
  }
  return value;
}

/**
 * Orders rows so each comes after the rows it points at. Rows that point at each other in a loop
 * can't be ordered; seed one side without the reference and patch it in a play function.
 */
export function insertionOrder(documents: SeedDocument[]): SeedDocument[] {
  const byKey = new Map(documents.filter((d) => d.key).map((d) => [d.key!, d]));
  const done = new Set<SeedDocument>();
  const visiting = new Set<SeedDocument>();
  const ordered: SeedDocument[] = [];
  const visit = (document: SeedDocument) => {
    if (done.has(document)) {
      return;
    }
    if (visiting.has(document)) {
      throw new Error(`Seed rows point at each other in a loop (at ${document.table} "${document.key}").`);
    }
    visiting.add(document);
    for (const key of referencedKeys(document.value)) {
      const target = byKey.get(key);
      if (!target) {
        throw new Error(`A ${document.table} row points at "${key}", but no seed row has that $key.`);
      }
      visit(target);
    }
    visiting.delete(document);
    done.add(document);
    ordered.push(document);
  };
  documents.forEach(visit);
  return ordered;
}
