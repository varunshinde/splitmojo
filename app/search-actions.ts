"use server";
import { requireUser } from "@/lib/auth";
import { searchForUser } from "@/lib/search-data";
import type { SearchResults } from "@/lib/search";

/** Global search: identity from the session, results scoped to the
 *  signed-in user's friends, groups, and expenses (lib/search-data). */
export async function globalSearchAction(query: string): Promise<SearchResults> {
  const me = await requireUser();
  return searchForUser(me.id, query);
}
