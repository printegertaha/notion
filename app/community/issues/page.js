import { Suspense } from "react";
import IssuesClient from "@/components/issues/IssuesClient.jsx";
import { IssuesPageSuspenseSkeleton } from "@/components/common/Skeleton.jsx";

export const metadata = {
  title: "المشاكل | مجتمع نوشه",
  description: "الإبلاغ عن مشاكل الموقع مع صور توضيحية ومتابعة حالة حلها.",
};

export default function CommunityIssuesPage() {
  return (
    <Suspense fallback={<IssuesPageSuspenseSkeleton />}>
      <IssuesClient />
    </Suspense>
  );
}
