import AdminDashboardClient from "@/components/admin/AdminDashboardClient.jsx";

export const metadata = {
  title: "لوحة الإدارة | مجتمع نوشه",
  description: "إدارة الميديا، المشاكل، الحسابات، الأجهزة، وسجل الإجراءات.",
};

export default function CommunityAdminPage() {
  return <AdminDashboardClient />;
}
