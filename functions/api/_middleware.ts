// Runs for /api/* only (static pages never start a Function). Reports unexpected errors to Sentry
// after the response is sent: errors behind 5xx responses tagged with captureLater, uncaught errors,
// and background errors passed to context.data.captureError.
import type { Env } from "../_lib/env.ts";
import { json } from "../_lib/http.ts";
import { report, takeCaptured } from "../_lib/sentry.ts";

export const onRequest: PagesFunction<Env> = async ({ request, env, next, data, waitUntil }) => {
  (data as Record<string, unknown>).captureError = (err: unknown) => waitUntil(report(env, err, request));
  try {
    const { err, res } = takeCaptured(await next());
    if (err !== undefined) waitUntil(report(env, err, request));
    return res;
  } catch (err) {
    waitUntil(report(env, err, request));
    return json({ error: "Something went wrong." }, 500);
  }
};
