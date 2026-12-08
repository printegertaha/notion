import AdminDashboardClient from "@/components/admin/AdminDashboardClient.jsx";

export const metadata = {
  title: "لوحة الإدارة | مجتمع نوشا",
  description:
    "إدارة الميديا، المشاكل، البلاغات، الحسابات، الأجهزة، وسجل الإجراءات.",
};

export default async function CommunityAdminPage({ searchParams }) {
  const sp = await searchParams;
  const initialTab = typeof sp?.tab === "string" ? sp.tab : "overview";
  return <AdminDashboardClient initialTab={initialTab} />;
}
