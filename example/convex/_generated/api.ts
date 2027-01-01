/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */


import type * as activity from "../activity.js";
import type * as functions from "../functions.js";
import type * as comments from "../comments.js";
import type * as deployment from "../deployment.js";
import type * as http from "../http.js";
import type * as lib from "../lib.js";
import type * as projects from "../projects.js";
import type * as tasks from "../tasks.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";
import { anyApi, componentsGeneric } from "convex/server";

const fullApi: ApiFromModules<{
  activity: typeof activity;
  functions: typeof functions;
  comments: typeof comments;
  deployment: typeof deployment;
  http: typeof http;
  lib: typeof lib;
  projects: typeof projects;
  tasks: typeof tasks;
  users: typeof users;
}> = anyApi as unknown as typeof fullApi;

/**
 * A utility for referencing Convex functions in your app's public API.
 */
export const api: FilterApi<
  typeof fullApi,
  FunctionReference<"query" | "mutation" | "action", "public">
> = anyApi as unknown as typeof api;

/**
 * A utility for referencing Convex functions in your app's internal API.
 */
export const internal: FilterApi<
  typeof fullApi,
  FunctionReference<"query" | "mutation" | "action", "internal">
> = anyApi as unknown as typeof internal;

export const components = componentsGeneric() as unknown as {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  taskCounts: import("@convex-dev/aggregate/_generated/component.js").ComponentApi<"taskCounts">;
};
