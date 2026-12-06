"use client";

import { useState } from "react";
import Link from "next/link";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Ban,
  Bug,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Flag,
  Laptop,
  Lock,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
  Unlock,
  Users,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import { useMediaStatus } from "@/components/community/MediaStatusContext.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import BanDeviceModal from "@/components/admin/BanDeviceModal.jsx";
import IssueCard from "@/components/issues/IssueCard.jsx";
import ImageLightboxDialog from "@/components/issues/ImageLightboxDialog.jsx";
import {
  AUDIT_ACTION_LABELS,
  REPORT_REASON_META,
  REPORT_STATUS_META,
  RESTRICTION_META,
  ROLE_LABELS_AR,
} from "@/lib/moderation/constants.js";

function formatShortDateAr(iso) {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function DeviceIcon({ type }) {
  if (type === "Mobile") return <Smartphone className="h-4 w-4 shrink-0" />;
  if (type === "Tablet") return <Tablet className="h-4 w-4 shrink-0" />;
  return <Laptop className="h-4 w-4 shrink-0" />;
}

export default function AdminDashboardClient({ initialTab = "overview" }) {
  const { user } = useApp();
  const { status: mediaStatus, openUserModeration } = useMediaStatus();
  const queryClient = useQueryClient();

  const isSuperAdmin = Boolean(mediaStatus?.isSuperAdmin || user?.isSuperAdmin);
  const canModerate = Boolean(mediaStatus?.canModerate || user?.canModerate);

  const validTabs = new Set(["overview", "users", "issues", "reports", "devices", "logs"]);
  const [tab, setTab] = useState(
    validTabs.has(initialTab) ? initialTab : "overview",
  ); // overview | users | issues | reports | devices | logs
  const [userSearch, setUserSearch] = useState("");
  const [userFilter, setUserFilter] = useState("all");

  const [issueStatusFilter, setIssueStatusFilter] = useState("open");
  const [lightboxState, setLightboxState] = useState({ open: false, images: [], index: 0 });

  const [reportStatusFilter, setReportStatusFilter] = useState("PENDING");
  const [reportTargetFilter, setReportTargetFilter] = useState("all");
  const [reportNotes, setReportNotes] = useState({});
  const [reportBusyId, setReportBusyId] = useState(null);

  const [deviceFilter, setDeviceFilter] = useState("prior_ban");
  const [deviceSearch, setDeviceSearch] = useState("");
  const [banDeviceTarget, setBanDeviceTarget] = useState(null);

  const [logActionFilter, setLogActionFilter] = useState("all");
  const [logSearch, setLogSearch] = useState("");
  const [selectedLog, setSelectedLog] = useState(null);

  const { data: overviewData, isLoading: overviewLoading } = useQuery({
    queryKey: communityQueryKeys.adminOverview(),
    enabled: canModerate,
    queryFn: async () => {
      const res = await fetch("/api/admin/overview", { cache: "no-store" });
      if (!res.ok) throw new Error("OVERVIEW_FAILED");
      return res.json();
    },
  });

  const { data: usersData, isLoading: usersLoading } = useQuery({
    queryKey: communityQueryKeys.adminUsers(userSearch, userFilter),
    enabled: isSuperAdmin && tab === "users",
    queryFn: async () => {
      const params = new URLSearchParams({ filter: userFilter, limit: "50" });
      if (userSearch.trim()) params.set("q", userSearch.trim());
      const res = await fetch(`/api/admin/users?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("USERS_FAILED");
      return res.json();
    },
  });

  const {
    data: issuesData,
    isLoading: issuesLoading,
    refetch: refetchIssues,
  } = useQuery({
    queryKey: communityQueryKeys.issues(issueStatusFilter, ""),
    enabled: canModerate && tab === "issues",
    queryFn: async () => {
      const res = await fetch(
        `/api/community/issues?status=${encodeURIComponent(issueStatusFilter)}&limit=30`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error("ISSUES_FAILED");
      return res.json();
    },
  });

  const {
    data: reportsData,
    isLoading: reportsLoading,
    refetch: refetchReports,
  } = useQuery({
    queryKey: communityQueryKeys.adminReports(reportStatusFilter, reportTargetFilter),
    enabled: canModerate && tab === "reports",
    queryFn: async () => {
      const params = new URLSearchParams({
        status: reportStatusFilter,
        targetType: reportTargetFilter,
      });
      const res = await fetch(`/api/admin/reports?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("REPORTS_FAILED");
      return res.json();
    },
  });

  const {
    data: devicesData,
    isLoading: devicesLoading,
    refetch: refetchDevices,
  } = useQuery({
    queryKey: communityQueryKeys.adminDevices(deviceFilter, deviceSearch),
    enabled: isSuperAdmin && tab === "devices",
    queryFn: async () => {
      const params = new URLSearchParams({ filter: deviceFilter });
      if (deviceSearch.trim()) params.set("q", deviceSearch.trim());
      const res = await fetch(`/api/admin/devices?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("DEVICES_FAILED");
      return res.json();
    },
  });

  const {
    data: logsPages,
    isLoading: logsLoading,
    hasNextPage: logsHasMore,
    isFetchingNextPage: logsFetchingMore,
    fetchNextPage: fetchMoreLogs,
  } = useInfiniteQuery({
    queryKey: communityQueryKeys.adminLogs(logActionFilter, logSearch),
    enabled: isSuperAdmin && tab === "logs",
    initialPageParam: null,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ action: logActionFilter, limit: "30" });
      if (logSearch.trim()) params.set("q", logSearch.trim());
      if (pageParam) params.set("cursor", pageParam);
      const res = await fetch(`/api/admin/logs?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("LOGS_FAILED");
      return res.json();
    },
    getNextPageParam: (last) => last?.nextCursor || undefined,
  });

  if (!canModerate) {
    return (
      <div className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] p-12 text-center space-y-3">
        <Lock className="h-8 w-8 mx-auto text-[var(--text-subtle)]" />
        <h1 className="text-base font-bold">هذه الصفحة مخصصة للإدارة فقط</h1>
        <p className="text-xs text-[var(--text-muted)]">
          لا تملك صلاحيات Super Admin أو Moderator للوصول إلى لوحة الإدارة.
        </p>
        <Link
          href="/community"
          className="inline-block rounded-xl bg-[var(--text)] text-[var(--bg)] px-4 py-2 text-xs font-semibold"
        >
          العودة للمجتمع
        </Link>
      </div>
    );
  }

  const tabs = isSuperAdmin
    ? [
        { key: "overview", label: "نظرة عامة", Icon: ShieldCheck },
        { key: "users", label: "المستخدمون والحظر", Icon: Users },
        { key: "issues", label: "إدارة المشاكل", Icon: Bug },
        { key: "reports", label: "بلاغات المحتوى", Icon: Flag, badge: kpis?.pendingReports },
        { key: "devices", label: "الأجهزة والحظر", Icon: Smartphone },
        { key: "logs", label: "سجل الإجراءات (Logs)", Icon: Activity },
      ]
    : [
        { key: "overview", label: "نظرة عامة", Icon: Shield },
        { key: "issues", label: "إدارة المشاكل", Icon: Bug },
        { key: "reports", label: "بلاغات المحتوى", Icon: Flag, badge: kpis?.pendingReports },
      ];

  const kpis = overviewData?.kpis || {};
  const usersList = usersData?.items || [];
  const issuesList = issuesData?.items || [];
  const reportsList = reportsData?.items || [];
  const reportCounts = reportsData?.counts || {};
  const devicesList = devicesData?.items || [];
  const logsList = logsPages?.pages ? logsPages.pages.flatMap((p) => p.items || []) : [];

  async function handleUpdateReportStatus(reportId, nextStatus) {
    if (!reportId || reportBusyId) return;
    setReportBusyId(reportId);
    try {
      const note = reportNotes[reportId];
      const res = await fetch(`/api/admin/reports/${encodeURIComponent(reportId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: nextStatus,
          reviewNote: typeof note === "string" ? note.trim() || null : undefined,
        }),
      });
      if (res.ok) {
        await Promise.all([
          refetchReports(),
          queryClient.invalidateQueries({ queryKey: communityQueryKeys.adminOverview() }),
        ]);
      }
    } finally {
      setReportBusyId(null);
    }
  }

  async function handleDeleteReportedContent(report) {
    if (!report || reportBusyId) return;
    setReportBusyId(report.id);
    try {
      const url =
        report.targetType === "COMMENT" && report.commentId
          ? `/api/community/comments/${encodeURIComponent(report.commentId)}`
          : report.targetType === "POST" && report.postId
            ? `/api/community/posts/${encodeURIComponent(report.postId)}`
            : null;
      if (!url) return;

      const res = await fetch(url, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason:
            reportNotes[report.id]?.trim() ||
            `حذف بناءً على بلاغ (${REPORT_REASON_META[report.reason]?.label || report.reason})`,
        }),
      });
      if (res.ok) {
        await Promise.all([
          refetchReports(),
          queryClient.invalidateQueries({ queryKey: ["admin"] }),
          queryClient.invalidateQueries({ queryKey: ["community"] }),
        ]);
      }
    } finally {
      setReportBusyId(null);
    }
  }

  async function handleUnbanDevice(banId) {
    const res = await fetch(`/api/admin/devices/${encodeURIComponent(banId)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      void refetchDevices();
      queryClient.invalidateQueries({ queryKey: ["admin"] });
    }
  }

  return (
    <>
      <div className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] overflow-hidden min-h-[78vh]">
        {/* Clean Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-500" />
              <h1 className="text-base sm:text-lg font-bold">
                {isSuperAdmin ? "لوحة إدارة الميديا — Super Admin" : "لوحة الإشراف — Moderator"}
              </h1>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              {isSuperAdmin
                ? "تحكم مركزي منظم في الحسابات، الحظر المخصّص للميديا، الأجهزة، المشاكل، وسجل إجراءات المشرفين."
                : "إدارة مشاكل الموقع وتحديث حالتها وحذف المحتوى المخالف — جميع الإجراءات مسجلة تلقائياً."}
            </p>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
            <Shield className="h-3.5 w-3.5" />
            <span>{ROLE_LABELS_AR[isSuperAdmin ? "SUPER_ADMIN" : "MODERATOR"]}</span>
          </span>
        </div>

        {/* Single-Row Scrollable Accessible Tablist */}
        <div
          role="tablist"
          aria-label="أقسام لوحة الإدارة"
          className="flex items-center border-b border-[var(--border)] overflow-x-auto px-2 sm:px-4"
        >
          {tabs.map(({ key, label, Icon, badge }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(key)}
                className={`relative shrink-0 px-3.5 py-3 text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition ${
                  active
                    ? "text-[var(--text)]"
                    : "text-[var(--text-subtle)] hover:text-[var(--text-muted)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
                {Number(badge || 0) > 0 && (
                  <span className="rounded-full bg-red-500/15 text-red-600 dark:text-red-400 px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                    {badge}
                  </span>
                )}
                {active && (
                  <span className="absolute bottom-0 inset-x-3 border-b-2 border-[var(--accent)]" />
                )}
              </button>
            );
          })}
        </div>

        {/* TAB CONTENT */}
        <div className="p-4 sm:p-6">
          {/* 1. OVERVIEW */}
          {tab === "overview" && (
            <div className="space-y-5">
              {overviewLoading ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 animate-pulse">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-24 rounded-2xl bg-[var(--surface-muted)]" />
                  ))}
                </div>
              ) : isSuperAdmin ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      {
                        label: "إجمالي المستخدمين",
                        value: kpis.totalUsers ?? 0,
                        Icon: Users,
                        targetTab: "users",
                      },
                      {
                        label: "قيود وحظر نشط",
                        value: kpis.activeRestrictionsCount ?? 0,
                        Icon: Ban,
                        targetTab: "users",
                      },
                      {
                        label: "مشاكل قيد المراجعة",
                        value: kpis.openIssues ?? 0,
                        Icon: Bug,
                        targetTab: "issues",
                      },
                      {
                        label: "بلاغات قيد المراجعة",
                        value: kpis.pendingReports ?? 0,
                        Icon: Flag,
                        targetTab: "reports",
                      },
                      {
                        label: "مشاكل تم حلها",
                        value: kpis.resolvedIssues ?? 0,
                        Icon: CheckCircle2,
                        targetTab: "issues",
                      },
                      {
                        label: "المشرفون (Moderators)",
                        value: kpis.moderatorsCount ?? 0,
                        Icon: Shield,
                        targetTab: "users",
                      },
                      {
                        label: "أجهزة سبق حظر حساباتها",
                        value: kpis.devicesWithPriorBan ?? 0,
                        Icon: Smartphone,
                        targetTab: "devices",
                      },
                      {
                        label: "أجهزة محظورة حالياً",
                        value: kpis.activeBannedDevices ?? 0,
                        Icon: ShieldAlert,
                        targetTab: "devices",
                      },
                      {
                        label: "إجراءات آخر 24 ساعة",
                        value: kpis.recentLogs24h ?? 0,
                        Icon: Activity,
                        targetTab: "logs",
                      },
                    ].map(({ label, value, Icon, targetTab }) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => setTab(targetTab)}
                        className="text-start rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 hover:border-[var(--accent)] p-4 space-y-1.5 cursor-pointer transition"
                      >
                        <Icon className="h-4 w-4 text-[var(--accent)]" />
                        <div className="text-xl font-bold tabular-nums">{value}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{label}</div>
                      </button>
                    ))}
                  </div>

                  <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/40 p-4 text-xs text-[var(--text-muted)] leading-relaxed space-y-1">
                    <p className="font-bold text-[var(--text)]">تلميح سريع للتصفح الهادئ:</p>
                    <p>
                      أثناء تصفحك العادي للمجتمع أو المشاكل، لن ترى أزراراً مزعجة — فقط زر «•••» صغير على كل منشور أو مشكلة، وزر الدرع الصغير على بروفايل أي مستخدم لفتح نافذة التحكم المنظمة مباشرة.
                    </p>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: "مشاكل قيد المراجعة", value: kpis.openIssues ?? 0, Icon: Clock },
                    { label: "بلاغات قيد المراجعة", value: kpis.pendingReports ?? 0, Icon: Flag },
                    { label: "مشاكل تم حلها", value: kpis.resolvedIssues ?? 0, Icon: CheckCircle2 },
                    { label: "إجمالي البوستات", value: kpis.totalPosts ?? 0, Icon: FileText },
                    { label: "إجمالي التعليقات", value: kpis.totalComments ?? 0, Icon: Activity },
                  ].map(({ label, value, Icon }) => (
                    <div
                      key={label}
                      className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 p-4 space-y-1.5"
                    >
                      <Icon className="h-4 w-4 text-[var(--accent)]" />
                      <div className="text-xl font-bold tabular-nums">{value}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{label}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 2. USERS & SANCTIONS (SUPER ADMIN ONLY) */}
          {tab === "users" && isSuperAdmin && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="h-3.5 w-3.5 text-[var(--text-subtle)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="ابحث بالاسم أو @username أو البريد أو رقم الهاتف…"
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] ps-9 pe-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { key: "all", label: "الكل" },
                    { key: "restricted", label: "المحظورون والمقيّدون" },
                    { key: "moderators", label: "المشرفون" },
                    { key: "media_deleted", label: "محذوفون من الميديا" },
                  ].map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setUserFilter(f.key)}
                      className={`rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer transition ${
                        userFilter === f.key
                          ? "bg-[var(--text)] text-[var(--bg)]"
                          : "border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {usersLoading ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  جاري تحميل قائمة الحسابات…
                </div>
              ) : usersList.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)] rounded-2xl border border-dashed border-[var(--border)]">
                  لا توجد حسابات مطابقة للبحث.
                </div>
              ) : (
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="جدول المستخدمين والحظر"
                  className="overflow-x-auto rounded-2xl border border-[var(--border)]"
                >
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-[var(--bg)] border-b border-[var(--border)] text-[var(--text-muted)]">
                        <th className="text-start py-2.5 px-3.5 font-bold">الحساب</th>
                        <th className="text-start py-2.5 px-3 font-bold">الدور</th>
                        <th className="text-start py-2.5 px-3 font-bold">حالة الميديا</th>
                        <th className="text-start py-2.5 px-3 font-bold">النشاط / الأجهزة</th>
                        <th className="text-end py-2.5 px-3.5 font-bold">التحكم</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {usersList.map((u) => (
                        <tr
                          key={u.id}
                          className="hover:bg-[var(--surface-hover)]/40 transition"
                        >
                          <th scope="row" className="text-start py-3 px-3.5 font-normal">
                            <div className="flex items-center gap-2.5 min-w-[180px]">
                              <CommunityAvatar user={u} size={34} />
                              <div className="min-w-0">
                                <div className="font-bold text-[var(--text)] truncate">
                                  {u.name}
                                </div>
                                <div className="text-[11px] text-[var(--text-subtle)] truncate flex items-center gap-1.5">
                                  {u.username && <span dir="ltr">@{u.username}</span>}
                                  {u.email && <span dir="ltr">· {u.email}</span>}
                                  {!u.email && u.phone && <span dir="ltr">· {u.phone}</span>}
                                </div>
                              </div>
                            </div>
                          </th>

                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                u.role === "SUPER_ADMIN"
                                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                  : u.role === "MODERATOR"
                                    ? "bg-sky-500/15 text-sky-600 dark:text-sky-400"
                                    : "bg-[var(--surface-muted)] text-[var(--text-muted)]"
                              }`}
                            >
                              {ROLE_LABELS_AR[u.role] || u.role}
                            </span>
                          </td>

                          <td className="py-3 px-3">
                            <div className="flex flex-wrap gap-1 max-w-[240px]">
                              {u.mediaDeletedAt && (
                                <span className="rounded-full bg-red-500/15 text-red-600 px-2 py-0.5 text-[10px] font-bold">
                                  محذوف من الميديا
                                </span>
                              )}
                              {u.activeRestrictions?.length > 0 ? (
                                u.activeRestrictions.map((r) => (
                                  <span
                                    key={r.id}
                                    className="rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 px-2 py-0.5 text-[10px] font-bold"
                                  >
                                    {RESTRICTION_META[r.type]?.shortLabel || r.type}
                                  </span>
                                ))
                              ) : !u.mediaDeletedAt ? (
                                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                                  سليم
                                </span>
                              ) : null}
                            </div>
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap text-[11px] text-[var(--text-muted)] tabular-nums">
                            {u.counts.posts} منشور · {u.counts.issues} مشكلة ·{" "}
                            {u.counts.devices} جهاز
                          </td>

                          <td className="py-3 px-3.5 text-end whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openUserModeration?.(u.id)}
                              className="rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--accent)] hover:text-white hover:border-[var(--accent)] px-3 py-1.5 text-xs font-semibold cursor-pointer transition"
                            >
                              {u.isProtectedSuperAdmin ? "محمي" : "إدارة"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 3. ISSUES QUEUE (SUPER ADMIN & MODERATOR) */}
          {tab === "issues" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  {[
                    { key: "open", label: "لم تُحل بعد" },
                    { key: "resolved", label: "تم الحل" },
                    { key: "all", label: "الكل" },
                  ].map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setIssueStatusFilter(f.key)}
                      className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold cursor-pointer transition ${
                        issueStatusFilter === f.key
                          ? "bg-[var(--text)] text-[var(--bg)]"
                          : "border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <Link
                  href="/community/issues"
                  className="text-xs font-semibold text-[var(--accent)] hover:underline"
                >
                  فتح صفحة المشاكل العامة ←
                </Link>
              </div>

              {issuesLoading ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  جاري تحميل المشاكل…
                </div>
              ) : issuesList.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)] rounded-2xl border border-dashed border-[var(--border)]">
                  لا توجد مشاكل في هذا القسم حالياً.
                </div>
              ) : (
                <div className="space-y-3">
                  {issuesList.map((issue) => (
                    <IssueCard
                      key={issue.id}
                      issue={issue}
                      onOpenLightbox={(imgs, idx) =>
                        setLightboxState({ open: true, images: imgs, index: idx })
                      }
                      onUpdated={() => {
                        void refetchIssues();
                        queryClient.invalidateQueries({ queryKey: ["admin", "overview"] });
                      }}
                      onDeleted={() => {
                        void refetchIssues();
                        queryClient.invalidateQueries({ queryKey: ["admin", "overview"] });
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 3.5 CONTENT REPORTS QUEUE (SUPER ADMIN & MODERATOR) */}
          {tab === "reports" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { key: "PENDING", label: `قيد المراجعة (${reportCounts.PENDING ?? 0})` },
                    { key: "REVIEWED", label: `تمت المراجعة (${reportCounts.REVIEWED ?? 0})` },
                    { key: "RESOLVED", label: `تم اتخاذ إجراء (${reportCounts.RESOLVED ?? 0})` },
                    { key: "DISMISSED", label: `مرفوض (${reportCounts.DISMISSED ?? 0})` },
                    { key: "all", label: "الكل" },
                  ].map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setReportStatusFilter(f.key)}
                      className={`rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer transition ${
                        reportStatusFilter === f.key
                          ? "bg-[var(--text)] text-[var(--bg)]"
                          : "border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  {[
                    { key: "all", label: "الكل" },
                    { key: "COMMENT", label: "تعليقات" },
                    { key: "POST", label: "منشورات" },
                  ].map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setReportTargetFilter(f.key)}
                      className={`rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer transition ${
                        reportTargetFilter === f.key
                          ? "bg-[var(--accent)] text-white"
                          : "border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {reportsLoading ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  جاري تحميل البلاغات…
                </div>
              ) : reportsList.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)] rounded-2xl border border-dashed border-[var(--border)]">
                  لا توجد بلاغات مطابقة للتصفية الحالية.
                </div>
              ) : (
                <div className="space-y-3">
                  {reportsList.map((r) => {
                    const reasonLabel =
                      REPORT_REASON_META[r.reason]?.label || r.reason;
                    const statusMeta =
                      REPORT_STATUS_META[r.status] || REPORT_STATUS_META.PENDING;
                    const isComment = r.targetType === "COMMENT";
                    const targetAuthor = isComment ? r.comment?.author : r.post?.author;
                    const targetText = isComment
                      ? r.comment?.body
                      : r.post?.title || r.post?.caption;
                    const isBusy = reportBusyId === r.id;

                    return (
                      <div
                        key={r.id}
                        className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <CommunityAvatar user={r.reporter} size={32} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap text-xs">
                                <span className="font-bold text-[var(--text)]">
                                  المبلّغ: {r.reporter?.name || "مستخدم"}
                                </span>
                                {r.reporter?.username && (
                                  <span dir="ltr" className="text-[var(--text-subtle)]">
                                    @{r.reporter.username}
                                  </span>
                                )}
                                <span className="rounded-full bg-[var(--surface-muted)] px-2 py-0.5 text-[10px] font-semibold">
                                  {isComment ? "بلاغ على تعليق" : "بلاغ على منشور"}
                                </span>
                              </div>
                              <div className="text-[11px] text-[var(--text-subtle)]">
                                تاريخ البلاغ: {formatShortDateAr(r.createdAt)} · السبب: {reasonLabel}
                              </div>
                            </div>
                          </div>

                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              statusMeta.tone === "amber"
                                ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                                : statusMeta.tone === "emerald"
                                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                  : statusMeta.tone === "blue"
                                    ? "bg-blue-500/15 text-blue-600 dark:text-blue-400"
                                    : "bg-[var(--surface-muted)] text-[var(--text-muted)]"
                            }`}
                          >
                            {statusMeta.label}
                          </span>
                        </div>

                        {r.details && (
                          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text-muted)]">
                            <span className="font-semibold text-[var(--text)]">تفاصيل البلاغ: </span>
                            {r.details}
                          </div>
                        )}

                        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-subtle)]">
                            <span>
                              صاحب المحتوى:{" "}
                              <strong className="text-[var(--text)]">
                                {targetAuthor?.name || "غير متوفر"}
                              </strong>
                              {targetAuthor?.username ? ` (@${targetAuthor.username})` : ""}
                            </span>
                            {r.post?.shareToken && (
                              <Link
                                href={`/s/${encodeURIComponent(r.post.shareToken)}`}
                                className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                              >
                                <ExternalLink className="h-3 w-3" />
                                <span>عرض</span>
                              </Link>
                            )}
                          </div>
                          <p className="text-xs text-[var(--text)] whitespace-pre-line break-words leading-relaxed">
                            {targetText || "المحتوى محذوف أو غير متوفر"}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            maxLength={500}
                            value={reportNotes[r.id] ?? r.reviewNote ?? ""}
                            onChange={(e) =>
                              setReportNotes((prev) => ({
                                ...prev,
                                [r.id]: e.target.value,
                              }))
                            }
                            placeholder="ملاحظة المراجعة (اختياري)…"
                            className="flex-1 min-w-[200px] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
                          />

                          <div className="flex items-center gap-1.5 flex-wrap">
                            {r.status !== "REVIEWED" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleUpdateReportStatus(r.id, "REVIEWED")}
                                className="rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--surface-hover)] disabled:opacity-50 cursor-pointer"
                              >
                                تمت المراجعة
                              </button>
                            )}
                            {r.status !== "RESOLVED" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleUpdateReportStatus(r.id, "RESOLVED")}
                                className="rounded-xl bg-emerald-600 text-white px-3 py-1.5 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                              >
                                تم الحل
                              </button>
                            )}
                            {r.status !== "DISMISSED" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleUpdateReportStatus(r.id, "DISMISSED")}
                                className="rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--text-muted)] hover:bg-[var(--surface-hover)] disabled:opacity-50 cursor-pointer"
                              >
                                رفض البلاغ
                              </button>
                            )}
                            {((isComment && r.comment) || (!isComment && r.post)) && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDeleteReportedContent(r)}
                                className="inline-flex items-center gap-1 rounded-xl bg-red-600 text-white px-3 py-1.5 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                                <span>{isComment ? "حذف التعليق" : "حذف المنشور"}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {r.reviewedBy && (
                          <div className="text-[11px] text-[var(--text-subtle)]">
                            آخر مراجعة بواسطة {r.reviewedBy.name} · {formatShortDateAr(r.reviewedAt)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 4. DEVICES & DEVICE BANS (SUPER ADMIN ONLY) */}
          {tab === "devices" && isSuperAdmin && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="h-3.5 w-3.5 text-[var(--text-subtle)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={deviceSearch}
                    onChange={(e) => setDeviceSearch(e.target.value)}
                    placeholder="ابحث بنوع الجهاز، النظام، المتصفح، اليوزر، أو IP…"
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] ps-9 pe-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { key: "prior_ban", label: "أجهزة لحسابات سبق حظرها" },
                    { key: "banned", label: "الأجهزة المحظورة حالياً" },
                    { key: "all", label: "كل الأجهزة المسجلة" },
                  ].map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setDeviceFilter(f.key)}
                      className={`rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer transition ${
                        deviceFilter === f.key
                          ? "bg-[var(--text)] text-[var(--bg)]"
                          : "border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {devicesLoading ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  جاري تحميل سجل الأجهزة…
                </div>
              ) : devicesList.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)] rounded-2xl border border-dashed border-[var(--border)]">
                  لا توجد أجهزة مسجلة مطابقة لهذا الفلتر بعد.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {devicesList.map((d) => (
                    <div
                      key={d.deviceKey}
                      className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/50 p-4 flex flex-wrap items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div className="h-9 w-9 rounded-xl border border-[var(--border)] bg-[var(--surface)] flex items-center justify-center text-[var(--text-muted)] shrink-0">
                          <DeviceIcon type={d.deviceType} />
                        </div>
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs sm:text-sm font-bold">
                              {d.deviceLabel}
                            </span>
                            {d.activeDeviceBan && (
                              <span className="rounded-full bg-red-500/15 text-red-600 px-2 py-0.5 text-[10px] font-bold">
                                محظور من الميديا
                              </span>
                            )}
                            {d.hadPriorBan && (
                              <span className="rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 px-2 py-0.5 text-[10px] font-bold">
                                سوابق حظر ({d.banCount})
                              </span>
                            )}
                            {d.isProtectedDevice && (
                              <span className="rounded-full bg-emerald-500/15 text-emerald-600 px-2 py-0.5 text-[10px] font-bold">
                                جهاز سوبر أدمن محمي
                              </span>
                            )}
                          </div>

                          <div className="text-[11px] text-[var(--text-subtle)] flex flex-wrap gap-2">
                            <span>الموديل: {d.deviceModel}</span>
                            <span>· IP: {d.lastIp || "—"}</span>
                            <span>· آخر نشاط: {formatShortDateAr(d.lastSeenAt)}</span>
                          </div>

                          {d.accounts?.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {d.accounts.map((acc, i) => (
                                <button
                                  key={`${acc.userId || "del"}-${i}`}
                                  type="button"
                                  disabled={!acc.userId}
                                  onClick={() => acc.userId && openUserModeration?.(acc.userId)}
                                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)] disabled:opacity-60 px-2 py-0.5 text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:cursor-default transition"
                                >
                                  <span className="font-semibold">{acc.name}</span>
                                  {acc.username && (
                                    <span dir="ltr" className="text-[var(--text-subtle)]">
                                      @{acc.username}
                                    </span>
                                  )}
                                  {acc.deleted && (
                                    <span className="text-red-500 text-[10px]">(محذوف)</span>
                                  )}
                                </button>
                              ))}
                            </div>
                          )}

                          {d.activeDeviceBan?.reason && (
                            <p className="text-[11px] text-red-500">
                              سبب الحظر: {d.activeDeviceBan.reason} (ينتهي:{" "}
                              {d.activeDeviceBan.expiresAt
                                ? formatShortDateAr(d.activeDeviceBan.expiresAt)
                                : "دائم"}
                              )
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0">
                        {d.isProtectedDevice ? null : d.activeDeviceBan ? (
                          <button
                            type="button"
                            onClick={() => void handleUnbanDevice(d.activeDeviceBan.id)}
                            className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] px-3 py-1.5 text-xs font-semibold cursor-pointer"
                          >
                            <Unlock className="h-3.5 w-3.5 text-emerald-500" />
                            <span>فك حظر الجهاز</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setBanDeviceTarget(d)}
                            className="inline-flex items-center gap-1 rounded-xl bg-red-600/10 text-red-600 hover:bg-red-600 hover:text-white px-3 py-1.5 text-xs font-semibold cursor-pointer transition"
                          >
                            <Ban className="h-3.5 w-3.5" />
                            <span>حظر الجهاز من الميديا</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 5. PROFESSIONAL AUDIT LOGS (SUPER ADMIN ONLY) */}
          {tab === "logs" && isSuperAdmin && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="h-3.5 w-3.5 text-[var(--text-subtle)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder="ابحث باسم المشرف، @username، الجهاز، IP، أو المحتوى…"
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] ps-9 pe-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <select
                  value={logActionFilter}
                  onChange={(e) => setLogActionFilter(e.target.value)}
                  aria-label="تصفية حسب نوع الإجراء"
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                >
                  <option value="all">جميع الإجراءات</option>
                  {Object.entries(AUDIT_ACTION_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              {logsLoading && logsList.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  جاري تحميل سجل الإجراءات…
                </div>
              ) : logsList.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)] rounded-2xl border border-dashed border-[var(--border)]">
                  لا توجد إجراءات مسجلة بعد. كل إجراء يقوم به أي مشرف أو سوبر أدمن سيظهر هنا تلقائياً بالتفصيل الكامل.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {logsList.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/50 p-4 space-y-2 hover:border-[var(--border-strong)] transition"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              log.actorRole === "SUPER_ADMIN"
                                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                : "bg-sky-500/15 text-sky-600 dark:text-sky-400"
                            }`}
                          >
                            {ROLE_LABELS_AR[log.actorRole] || log.actorRole}
                          </span>
                          <span className="rounded-full bg-[var(--surface-muted)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                            {AUDIT_ACTION_LABELS[log.action] || log.action}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedLog(log)}
                          className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition"
                        >
                          التفاصيل الكاملة
                        </button>
                      </div>

                      <p className="text-xs sm:text-[13px] leading-relaxed text-[var(--text)] font-medium">
                        {log.sentenceAr}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-subtle)]">
                        <span>الجهاز: {log.actorDeviceLabel}</span>
                        <span>· التاريخ: {log.dateText}</span>
                        <span>· الساعة: {log.timeText}</span>
                        {log.actorIp && <span>· IP: {log.actorIp}</span>}
                      </div>
                    </div>
                  ))}

                  {logsHasMore && (
                    <div className="pt-2 text-center">
                      <button
                        type="button"
                        disabled={logsFetchingMore}
                        onClick={() => void fetchMoreLogs()}
                        className="rounded-xl border border-[var(--border)] px-5 py-2 text-xs font-semibold hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        {logsFetchingMore ? "جاري التحميل…" : "تحميل سجلات أقدم"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Full Log Details Popup */}
      <NativeDialog
        open={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
        title="تفاصيل سجل الإجراء"
        subtitle={
          selectedLog
            ? `${AUDIT_ACTION_LABELS[selectedLog.action] || selectedLog.action}`
            : null
        }
        maxWidthClass="max-w-lg"
      >
        {selectedLog && (
          <div className="p-5 space-y-4 text-xs">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3.5 leading-relaxed font-medium text-[var(--text)]">
              {selectedLog.sentenceAr}
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[
                { label: "المنفّذ", value: `${selectedLog.actorName}${selectedLog.actorUsername ? ` (@${selectedLog.actorUsername})` : ""}` },
                { label: "الصلاحية", value: ROLE_LABELS_AR[selectedLog.actorRole] || selectedLog.actorRole },
                { label: "التاريخ", value: selectedLog.dateText },
                { label: "الساعة", value: selectedLog.timeText },
                { label: "الجهاز", value: selectedLog.actorDeviceLabel },
                { label: "النظام / المتصفح", value: `${selectedLog.actorOs || "—"} / ${selectedLog.actorBrowser || "—"}` },
                { label: "عنوان IP", value: selectedLog.actorIp || "—" },
                { label: "نوع الهدف", value: selectedLog.targetType },
              ].map(({ label, value }) => (
                <div
                  key={label}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/40 p-2.5"
                >
                  <dt className="text-[10px] text-[var(--text-subtle)]">{label}</dt>
                  <dd className="font-semibold text-[var(--text)] mt-0.5 break-words">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>

            {selectedLog.targetSummary && (
              <div className="space-y-1">
                <div className="text-[11px] font-bold text-[var(--text-muted)]">
                  ملخص المحتوى / الهدف
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 whitespace-pre-wrap break-words">
                  {selectedLog.targetSummary}
                </div>
              </div>
            )}

            {selectedLog.detailsJson && Object.keys(selectedLog.detailsJson).length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-bold text-[var(--text-muted)]">
                  بيانات إضافية مسجّلة
                </div>
                <pre
                  dir="ltr"
                  className="rounded-xl border border-[var(--border)] bg-[var(--code-bg)] p-3 text-[11px] overflow-x-auto max-h-48"
                >
                  {JSON.stringify(selectedLog.detailsJson, null, 2)}
                </pre>
              </div>
            )}

            {selectedLog.actorUserAgent && (
              <div className="space-y-1">
                <div className="text-[11px] font-bold text-[var(--text-muted)]">
                  User-Agent الكامل
                </div>
                <div
                  dir="ltr"
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2.5 text-[10.5px] text-[var(--text-muted)] break-all font-mono"
                >
                  {selectedLog.actorUserAgent}
                </div>
              </div>
            )}
          </div>
        )}
      </NativeDialog>

      <BanDeviceModal
        open={Boolean(banDeviceTarget)}
        device={banDeviceTarget}
        sourceUserId={banDeviceTarget?.accounts?.[0]?.userId || null}
        onClose={() => setBanDeviceTarget(null)}
        onBanned={() => {
          void refetchDevices();
          queryClient.invalidateQueries({ queryKey: ["admin"] });
        }}
      />

      <ImageLightboxDialog
        open={lightboxState.open}
        images={lightboxState.images}
        activeIndex={lightboxState.index}
        onChangeIndex={(idx) => setLightboxState((s) => ({ ...s, index: idx }))}
        onClose={() => setLightboxState((s) => ({ ...s, open: false }))}
      />
    </>
  );
}
