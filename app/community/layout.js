import CommunityShell from "@/components/community/CommunityShell.jsx";

export const metadata = {
  title: "مجتمع نوشا | Nosha Community",
  description: "تصفح وشارك ملخصات وملاحظات نوشا مع أصدقائك ومجتمع الطلاب.",
};

export default function CommunityLayout({ children }) {
  return <CommunityShell>{children}</CommunityShell>;
}
