import CommunityShell from "@/components/community/CommunityShell.jsx";

export const metadata = {
  title: "مجتمع نوشه | Nosha Community",
  description: "تصفح وشارك ملخصات وملاحظات نوشه مع أصدقائك ومجتمع الطلاب.",
};

export default function CommunityLayout({ children }) {
  return <CommunityShell>{children}</CommunityShell>;
}
