import { createHandler } from "./handler.js";

Deno.serve(createHandler({ env: (k: string) => Deno.env.get(k), fetch }));
