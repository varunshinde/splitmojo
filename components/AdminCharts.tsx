"use client";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend, CartesianGrid } from "recharts";

/** Daily signups vs. expenses for the admin overview (last 30 days). */
export function DailyActivityChart({ data }: { data: { day: string; signups: number; expenses: number }[] }) {
  const rows = data.map((d) => ({ ...d, label: d.day.slice(5) }));
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -18 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-neutral-200)" />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--color-neutral-500)" }} minTickGap={24} />
          <YAxis tick={{ fontSize: 11, fill: "var(--color-neutral-500)" }} allowDecimals={false} />
          <Tooltip />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Area type="monotone" dataKey="signups" name="Signups" stroke="#1cc29f" fill="#1cc29f" fillOpacity={0.25} />
          <Area type="monotone" dataKey="expenses" name="Expenses" stroke="#ff652f" fill="#ff652f" fillOpacity={0.2} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
