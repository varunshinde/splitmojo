import { redirect } from "next/navigation";

// Search is now a layer over every logged-in page (the header pill /
// ⌘K overlay), not a destination. The old search page redirects to the
// dashboard so existing links and bookmarks never dead-end.
export default function SearchPage() {
  redirect("/dashboard");
}
