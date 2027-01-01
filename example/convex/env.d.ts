// The deployment's environment variables, as Convex functions read them. (A Convex app usually
// gets this from @types/node; the example keeps its dependencies small.)
declare const process: { env: Record<string, string | undefined> };
