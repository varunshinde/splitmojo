// Feedback limits, shared by the server action and the form.
// 1,000 characters ≈ 160–180 words: enough for "what I did, what I
// expected, what happened" in a bug report, short enough to be read.
// 5 submissions per user per day keeps the inbox human-scale.
export const FEEDBACK_MAX_CHARS = 1000;
export const FEEDBACK_DAILY_LIMIT = 5;
export const FEEDBACK_CATEGORIES = ["bug", "idea", "other"] as const;
