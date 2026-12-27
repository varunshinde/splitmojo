"use client";

import { useMemo, useState } from "react";
import { DEMO_KINDS, DEMO_PRESETS, normalizeKinds, planDemoBatch, type DemoKind } from "@/lib/demo-data";
import { Button, Input, buttonClass } from "@/components/ui/ui";
import { generateDemoAction } from "@/app/admin/demo/actions";

export interface DemoTargetOption {
  id: string;
  name: string;
  email: string;
}

/**
 * Generate form: target picker (server-searched, real accounts only),
 * kind checkboxes with presets, live row-count preview, and typed
 * confirmation (the target's exact email, like admin user deletion).
 */
export function AdminDemoForm({ targets, query }: { targets: DemoTargetOption[]; query: string }) {
  const [kinds, setKinds] = useState<DemoKind[]>(["friends", "groups", "expenses"]);
  const [targetId, setTargetId] = useState(targets[0]?.id ?? "");
  const target = targets.find((t) => t.id === targetId);

  const plan = useMemo(() => {
    try {
      return planDemoBatch(kinds);
    } catch {
      return null;
    }
  }, [kinds]);
  const normalized = useMemo(() => {
    try {
      return normalizeKinds(kinds);
    } catch {
      return [] as DemoKind[];
    }
  }, [kinds]);

  const toggle = (key: DemoKind) =>
    setKinds((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));

  return (
    <div className="space-y-4">
      <form method="get" action="/admin/demo" className="flex flex-wrap items-end gap-2">
        <label className="min-w-56 flex-1 text-sm font-medium text-ink">
          Find target user by email
          <Input name="q" defaultValue={query} placeholder="name@example.org" className="mt-1" />
        </label>
        <Button type="submit" variant="secondary">Search</Button>
      </form>

      <form action={generateDemoAction} className="space-y-4">
        <fieldset>
          <legend className="text-sm font-medium text-ink">Target user (real accounts only)</legend>
          {targets.length === 0 ? (
            <p className="mt-1 text-sm text-neutral-500">
              No matching real account. Placeholder, deleted, and demo users are excluded. Search by email above.
            </p>
          ) : (
            <div className="mt-2 space-y-1">
              {targets.map((t) => (
                <label key={t.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-neutral-200 px-3 py-2 text-sm hover:bg-neutral-50">
                  <input
                    type="radio"
                    name="targetUserId"
                    value={t.id}
                    checked={targetId === t.id}
                    onChange={() => setTargetId(t.id)}
                    className="h-4 w-4 shrink-0 accent-teal-700"
                  />
                  <span className="min-w-0">
                    <span className="font-medium text-ink">{t.name}</span>{" "}
                    <span className="break-all text-neutral-500">{t.email}</span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <div>
          <p className="text-sm font-medium text-ink">Preset</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {DEMO_PRESETS.map((preset) => (
              <button
                key={preset.key}
                type="button"
                onClick={() => setKinds(preset.kinds)}
                className={buttonClass("secondary", "px-3 py-1.5 text-xs")}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <fieldset>
          <legend className="text-sm font-medium text-ink">Kinds of demo data</legend>
          <div className="mt-2 grid gap-1 sm:grid-cols-2">
            {DEMO_KINDS.map((kind) => {
              const implied = normalized.includes(kind.key) && !kinds.includes(kind.key);
              return (
                <label key={kind.key} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border border-neutral-200 px-3 py-2 text-sm hover:bg-neutral-50">
                  <input
                    type="checkbox"
                    name="kinds"
                    value={kind.key}
                    checked={kinds.includes(kind.key) || implied}
                    disabled={implied}
                    onChange={() => toggle(kind.key)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-teal-700"
                  />
                  <span className="min-w-0">
                    <span className="font-medium text-ink">{kind.label}</span>
                    {implied && <span className="text-neutral-500"> (included automatically)</span>}
                    <span className="block text-neutral-500">{kind.blurb}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <p className="rounded-xl bg-neutral-50 px-4 py-3 text-sm text-neutral-700" aria-live="polite">
          {plan
            ? <>Preview: about <strong>{plan.totalRows} rows</strong> ({Object.entries(plan.counts).map(([t, n]) => `${n} ${t}`).join(", ")}). Every row is recorded in the batch manifest and can be removed exactly.</>
            : "Pick at least one kind to see the row-count preview."}
        </p>

        <label className="block text-sm font-medium text-ink">
          Type the target email to confirm{target ? <> (<span className="break-all">{target.email}</span>)</> : null}
          <Input name="confirmEmail" autoComplete="off" placeholder="target email" className="mt-1" required />
        </label>

        <Button type="submit" disabled={!target || !plan}>Generate demo data</Button>
        <p className="text-xs text-neutral-500">
          Demo people are labeled “(demo)”, use @example.com addresses, and cannot sign in. No emails or
          notifications are sent. One active batch per kind per user: overlapping kinds are refused until the
          earlier batch is removed.
        </p>
      </form>
    </div>
  );
}
