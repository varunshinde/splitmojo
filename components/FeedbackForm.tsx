"use client";
import { useState } from "react";
import { submitFeedbackForm } from "@/app/feedback/actions";
import { FEEDBACK_MAX_CHARS } from "@/lib/feedback";
import { Button, Label, selectClass } from "./ui/ui";

export function FeedbackForm() {
  const [text, setText] = useState("");
  return (
    <form action={submitFeedbackForm} className="space-y-4">
      <div>
        <Label htmlFor="category">What kind of feedback is this?</Label>
        <select id="category" name="category" defaultValue="idea" className={`${selectClass} w-full`}>
          <option value="bug">Something is broken (bug)</option>
          <option value="idea">An idea or suggestion</option>
          <option value="other">Something else</option>
        </select>
      </div>
      <div>
        <Label htmlFor="message">Your feedback</Label>
        <textarea
          id="message"
          name="message"
          required
          maxLength={FEEDBACK_MAX_CHARS}
          rows={6}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Tell us what happened, what you expected, or what you'd love to see…"
          className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base focus:border-brand focus:outline-none md:text-sm"
        />
        <p className={`mt-1 text-right text-xs ${text.length >= FEEDBACK_MAX_CHARS ? "font-semibold text-red-700" : "text-neutral-400"}`}>
          {text.length} / {FEEDBACK_MAX_CHARS}
        </p>
      </div>
      <Button type="submit" className="w-full py-2.5">Send feedback</Button>
    </form>
  );
}
