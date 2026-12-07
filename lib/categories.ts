// The curated expense category list. Categories are stored as plain
// strings on the expense (older free-text values keep working — the
// select keeps an unknown current value as its own option), so this list
// can grow without a migration. Icons render inside the native select
// and next to category labels.
export const EXPENSE_CATEGORIES: { value: string; icon: string }[] = [
  { value: "General", icon: "🧾" },
  { value: "Food & drink", icon: "🍽️" },
  { value: "Groceries", icon: "🛒" },
  { value: "Dining out", icon: "🍔" },
  { value: "Coffee", icon: "☕" },
  { value: "Alcohol", icon: "🍺" },
  { value: "Home", icon: "🏠" },
  { value: "Rent", icon: "🔑" },
  { value: "Utilities", icon: "💡" },
  { value: "Transportation", icon: "🚌" },
  { value: "Car", icon: "🚗" },
  { value: "Taxi & rideshare", icon: "🚕" },
  { value: "Flights", icon: "✈️" },
  { value: "Travel", icon: "🧳" },
  { value: "Hotel", icon: "🏨" },
  { value: "Entertainment", icon: "🎉" },
  { value: "Movies", icon: "🎬" },
  { value: "Games", icon: "🎮" },
  { value: "Sports & outdoors", icon: "⚽" },
  { value: "Shopping", icon: "🛍️" },
  { value: "Clothing", icon: "👕" },
  { value: "Health", icon: "🩺" },
  { value: "Education", icon: "🎓" },
  { value: "Work", icon: "💼" },
  { value: "Pets", icon: "🐾" },
  { value: "Gifts", icon: "🎁" },
  { value: "Subscriptions", icon: "🔁" },
  { value: "Other", icon: "📦" },
];

export function categoryIcon(value: string): string {
  return EXPENSE_CATEGORIES.find((c) => c.value === value)?.icon ?? "🧾";
}
