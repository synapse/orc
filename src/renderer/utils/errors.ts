/** Anything thrown or rejected, reduced to the text a dialog or toast can show. */
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
