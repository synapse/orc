/**
 * Anything thrown or rejected, reduced to the text a dialog or toast can show. Electron wraps handler
 * rejections in an RPC envelope ("Error invoking remote method '<channel>': …"); users can act on the
 * cause, not the plumbing, so the envelope is stripped here once for every error surface.
 */
export const errorMessage = (error: unknown) =>
  (error instanceof Error ? error.message : String(error))
    .replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
