import type { GenericDataModel, WithoutSystemFields } from 'convex/server';
import type { GenericId } from 'convex/values';

/** In `refText` templates, where the row's id goes. Chosen so `encodeURIComponent` leaves it alone. */
export const SEED_REF_TOKEN = '__seed_ref__';

/**
 * Stands in for the id of the seed row with this `$key`, until the worker inserts it. With
 * `$seedText`, it stands in for that text, with `SEED_REF_TOKEN` replaced by the id.
 */
export type SeedRef = { readonly $seedRef: string; readonly $seedText?: string };

export function ref(key: string): SeedRef {
  return { $seedRef: key };
}

/**
 * A string built around a seeded row's id, such as a path or a slug that embeds it:
 * `refText('apollo', '/projects/__seed_ref__')`. Typed as a string so it fits string fields.
 */
export function refText(key: string, template: string): string {
  if (!template.includes(SEED_REF_TOKEN)) {
    throw new Error(`refText("${key}", …) needs ${SEED_REF_TOKEN} in its text, where the id goes.`);
  }
  return { $seedRef: key, $seedText: template } satisfies SeedRef as unknown as string;
}

export function isSeedRef(value: unknown): value is SeedRef {
  return typeof value === 'object' && value !== null && typeof (value as SeedRef).$seedRef === 'string';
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

type Fields<DataModel extends GenericDataModel, Table extends keyof DataModel & string> = WithRefs<
  WithoutSystemFields<DataModel[Table]['document']>
>;

export type SeedRow<DataModel extends GenericDataModel, Table extends keyof DataModel & string> = Fields<
  DataModel,
  Table
> &
  (
    | { $key?: string; $patch?: undefined }
    | {
        $key: string;
        /**
         * Written after every row exists, for a field that points at a row inserted later, such as
         * two rows that point at each other.
         */
        $patch: Partial<Fields<DataModel, Table>>;
      }
  );

/** Rows per table. Rows are inserted after the rows they point at, otherwise in the order written. */
export type SeedTables<DataModel extends GenericDataModel> = {
  [Table in keyof DataModel & string]?: SeedRow<DataModel, Table>[];
};

export type SeedDocument =
  | {
      table: string;
      key?: string;
      value: Record<string, unknown>;
      /** Fields written once every row exists. */
      patch?: Record<string, unknown>;
    }
  | {
      /**
       * A change to a row that is already there, such as one a custom `insertSeedRow` added under
       * an extra key. Patches run after every row is inserted, in the order they are listed.
       */
      table: string;
      key: string;
      value?: undefined;
      patch: Record<string, unknown>;
    };

/** A story's database: the rows to insert. */
export type ConvexStoryDatabase = { documents: SeedDocument[] };

/**
 * Describe a story's database with typed rows.
 * A row with `$key` can be pointed at from any other row with `ref(key)`, in any order.
 */
export function seed<DataModel extends GenericDataModel>(tables: SeedTables<DataModel>): ConvexStoryDatabase {
  const documents: SeedDocument[] = [];
  for (const [table, rows] of Object.entries(tables)) {
    for (const row of (rows ?? []) as Array<Record<string, unknown>>) {
      const { $key, $patch, ...value } = row;
      if ($patch && typeof $key !== 'string') {
        throw new Error(`A ${table} row has $patch but no $key.`);
      }
      documents.push({
        table,
        key: typeof $key === 'string' ? $key : undefined,
        value,
        ...($patch ? { patch: $patch as Record<string, unknown> } : {}),
      });
    }
  }
  return { documents };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !(value instanceof ArrayBuffer) && !ArrayBuffer.isView(value);
}

/** The row keys a value points at. */
export function referencedKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (isSeedRef(value)) {
    keys.add(value.$seedRef);
  } else if (Array.isArray(value)) {
    value.forEach((item) => referencedKeys(item, keys));
  } else if (isPlainObject(value)) {
    Object.values(value).forEach((item) => referencedKeys(item, keys));
  }
  return keys;
}

/** Replaces every `ref()` and `refText()` in a value with the id, or text, it stands for. */
export function resolveRefs(value: unknown, ids: ReadonlyMap<string, string>): unknown {
  if (isSeedRef(value)) {
    const id = ids.get(value.$seedRef);
    if (!id) {
      throw new Error(`No seed row has $key "${value.$seedRef}".`);
    }
    return value.$seedText === undefined ? id : value.$seedText.replaceAll(SEED_REF_TOKEN, id);
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveRefs(item, ids));
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveRefs(item, ids)]));
  }
  return value;
}

/**
 * Orders rows so each comes after the rows it points at. Rows that point at each other in a loop
 * can't be ordered: give one side the reference in `$patch` instead.
 */
export function insertionOrder(documents: SeedDocument[]): SeedDocument[] {
  const byKey = new Map(documents.filter((d) => d.key && d.value).map((d) => [d.key!, d]));
  const done = new Set<SeedDocument>();
  const visiting = new Set<SeedDocument>();
  const ordered: SeedDocument[] = [];
  const visit = (document: SeedDocument) => {
    if (done.has(document)) {
      return;
    }
    if (visiting.has(document)) {
      throw new Error(
        `Seed rows point at each other in a loop (at ${document.table} "${document.key}"). Move one reference into $patch.`
      );
    }
    visiting.add(document);
    for (const key of referencedKeys(document.value)) {
      const target = byKey.get(key);
      if (target) {
        visit(target);
      }
      // A key no row has may be one a custom `insertSeedRow` adds; resolving reports it otherwise.
    }
    visiting.delete(document);
    done.add(document);
    ordered.push(document);
  };
  documents.forEach(visit);
  return ordered;
}
