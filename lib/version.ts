/**
 * The build this code was compiled from. On Vercel it's the short commit
 * SHA of the deployment (inlined by next.config.ts); locally it's "dev".
 * The client bundle and /api/version share this value, so a mismatch
 * between the page a user loaded and what the server now reports can only
 * mean a newer deployment has gone live since their page loaded.
 */
export const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";
