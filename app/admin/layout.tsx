import type { ReactNode } from "react";
import { requireAdmin } from "@/lib/admin";
import { AdminTabs } from "@/components/AdminTabs";

export const dynamic = "force-dynamic";

/**
 * Every /admin page sits behind requireAdmin(): signed-in admins only,
 * everyone else (including signed-in non-admins) gets a 404. Each admin
 * server action re-checks independently — this layout is not the boundary.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const admin = await requireAdmin();
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-ink">Admin panel</h1>
          <p className="text-sm text-neutral-500">
            Signed in as admin <span className="font-medium text-neutral-700">{admin.email}</span> · every change is written to the audit log
          </p>
        </div>
      </div>
      <AdminTabs />
      {children}
    </div>
  );
}
