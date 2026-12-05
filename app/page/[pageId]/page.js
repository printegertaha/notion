"use client";

import { use } from "react";
import PageWorkspace from "@/components/page/PageWorkspace.jsx";

export default function PageRoute({ params }) {
  const { pageId } = use(params);
  return <PageWorkspace key={pageId} pageId={pageId} />;
}
