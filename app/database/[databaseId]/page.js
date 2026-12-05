"use client";

import { use } from "react";
import AppShell from "@/components/shell/AppShell.jsx";
import DatabaseContainer from "@/components/database/DatabaseContainer.jsx";

export default function DatabaseFullPage({ params }) {
  const { databaseId } = use(params);

  return (
    <AppShell>
      <div className="mx-auto max-w-6xl p-4 sm:p-8">
        <DatabaseContainer databaseId={databaseId} />
      </div>
    </AppShell>
  );
}
