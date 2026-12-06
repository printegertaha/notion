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
  getAuditActionLabel,
  getRoleLabel,
} from "@/lib/moderation/constants.js";

function formatShortDate(iso, isAr) {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat(isAr ? "ar-EG" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatLogDate(iso, fallback, isAr) {
  if (isAr && fallback) return fallback;
  if (!iso) return fallback || "—";
  try {
    return new Intl.DateTimeFormat(isAr ? "ar-EG" : "en-US", {
      dateStyle: "medium",
    }).format(new Date(iso));
  } catch {
    return fallback || iso;
  }
}

function formatLogTime(iso, fallback, isAr) {
  if (isAr && fallback) return fallback;
  if (!iso) return fallback || "—";
  try {
    return new Intl.DateTimeFormat(isAr ? "ar-EG" : "en-US", {
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return fallback || iso;
  }
}

function formatAuditLogSentence(log, isAr, lang) {
  if (isAr) return log.sentenceAr;
  const actor = log.actorUsername
    ? `${log.actorName} (@${log.actorUsername})`
    : log.actorName || "Admin";
  const actionLabel = getAuditActionLabel(log.action, lang);
  const targetPart = log.targetSummary
    ? ` — ${log.targetSummary}`
    : log.targetUsername
      ? ` (@${log.targetUsername})`
      : "";
  return `${actor} (${getRoleLabel(log.actorRole, lang)}): ${actionLabel}${targetPart}`;
}

function DeviceIcon({ type }) {
  if (type === "Mobile") return <Smartphone className="h-4 w-4 shrink-0" />;
  if (type === "Tablet") return <Tablet className="h-4 w-4 shrink-0" />;
  return <Laptop className="h-4 w-4 shrink-0" />;
}

export default function AdminDashboardClient({ initialTab = "overview" }) {
  const { user, lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const getRestrictionShortLabel = (type) =>
    (isAr ? RESTRICTION_META[type]?.shortLabel : RESTRICTION_META[type]?.shortLabelEn) || type;
  const getReportReasonLabel = (reason) =>
    (isAr ? REPORT_REASON_META[reason]?.label : REPORT_REASON_META[reason]?.labelEn) || reason;
  const getReportStatusLabel = (status) =>
    (isAr ? REPORT_STATUS_META[status]?.label : REPORT_STATUS_META[status]?.labelEn) || status;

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
        <h1 className="text-base font-bold">
          {L("هذه الصفحة مخصصة للإدارة فقط", "This page is for administrators only")}
        </h1>
        <p className="text-xs text-[var(--text-muted)]">
          {L(
            "لا تملك صلاحيات Super Admin أو Moderator للوصول إلى لوحة الإدارة.",
            "You do not have Super Admin or Moderator permissions to access the admin dashboard.",
          )}
        </p>
        <Link
          href="/community"
          className="inline-block rounded-xl bg-[var(--text)] text-[var(--bg)] px-4 py-2 text-xs font-semibold"
        >
          {L("العودة للمجتمع", "Back to Community")}
        </Link>
      </div>
    );
  }

  const kpis = overviewData?.kpis || {};
  const usersList = usersData?.items || [];
  const issuesList = issuesData?.items || [];
  const reportsList = reportsData?.items || [];
  const reportCounts = reportsData?.counts || {};
  const devicesList = devicesData?.items || [];
  const logsList = logsPages?.pages ? logsPages.pages.flatMap((p) => p.items || []) : [];

  const tabs = isSuperAdmin
    ? [
        { key: "overview", label: L("نظرة عامة", "Overview"), Icon: ShieldCheck },
        { key: "users", label: L("المستخدمون والحظر", "Users & Bans"), Icon: Users },
        { key: "issues", label: L("إدارة المشاكل", "Issues"), Icon: Bug },
        {
          key: "reports",
          label: L("بلاغات المحتوى", "Content Reports"),
          Icon: Flag,
          badge: kpis?.pendingReports,
        },
        { key: "devices", label: L("الأجهزة والحظر", "Devices & Bans"), Icon: Smartphone },
        { key: "logs", label: L("سجل الإجراءات (Logs)", "Audit Logs"), Icon: Activity },
      ]
    : [
        { key: "overview", label: L("نظرة عامة", "Overview"), Icon: Shield },
        { key: "issues", label: L("إدارة المشاكل", "Issues"), Icon: Bug },
        {
          key: "reports",
          label: L("بلاغات المحتوى", "Content Reports"),
          Icon: Flag,
          badge: kpis?.pendingReports,
        },
      ];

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
            (isAr
              ? `حذف بناءً على بلاغ (${getReportReasonLabel(report.reason)})`
              : `Deleted based on report (${getReportReasonLabel(report.reason)})`),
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
                {isSuperAdmin
                  ? L("لوحة إدارة الميديا — Super Admin", "Media Admin Dashboard — Super Admin")
                  : L("لوحة الإشراف — Moderator", "Moderation Dashboard — Moderator")}
              </h1>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              {isSuperAdmin
                ? L(
                    "تحكم مركزي منظم في الحسابات، الحظر المخصّص للميديا، الأجهزة، المشاكل، وسجل إجراءات المشرفين.",
                    "Centralized control for accounts, granular Media bans, devices, issues, and moderator audit logs.",
                  )
                : L(
                    "إدارة مشاكل الموقع وتحديث حالتها وحذف المحتوى المخالف — جميع الإجراءات مسجلة تلقائياً.",
                    "Manage site issues, update their status, and remove violating content — all actions are logged automatically.",
                  )}
            </p>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
            <Shield className="h-3.5 w-3.5" />
            <span>{getRoleLabel(isSuperAdmin ? "SUPER_ADMIN" : "MODERATOR", lang)}</span>
          </span>
        </div>

        {/* Single-Row Scrollable Accessible Tablist */}
        <div
          role="tablist"
          aria-label={L("أقسام لوحة الإدارة", "Admin dashboard sections")}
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
                        label: L("إجمالي المستخدمين", "Total users"),
                        value: kpis.totalUsers ?? 0,
                        Icon: Users,
                        targetTab: "users",
                      },
                      {
                        label: L("قيود وحظر نشط", "Active restrictions & bans"),
                        value: kpis.activeRestrictionsCount ?? 0,
                        Icon: Ban,
                        targetTab: "users",
                      },
                      {
                        label: L("مشاكل قيد المراجعة", "Open issues"),
                        value: kpis.openIssues ?? 0,
                        Icon: Bug,
                        targetTab: "issues",
                      },
                      {
                        label: L("بلاغات قيد المراجعة", "Pending reports"),
                        value: kpis.pendingReports ?? 0,
                        Icon: Flag,
                        targetTab: "reports",
                      },
                      {
                        label: L("مشاكل تم حلها", "Resolved issues"),
                        value: kpis.resolvedIssues ?? 0,
                        Icon: CheckCircle2,
                        targetTab: "issues",
                      },
                      {
                        label: L("المشرفون (Moderators)", "Moderators"),
                        value: kpis.moderatorsCount ?? 0,
                        Icon: Shield,
                        targetTab: "users",
                      },
                      {
                        label: L("أجهزة سبق حظر حساباتها", "Devices with prior bans"),
                        value: kpis.devicesWithPriorBan ?? 0,
                        Icon: Smartphone,
                        targetTab: "devices",
                      },
                      {
                        label: L("أجهزة محظورة حالياً", "Currently banned devices"),
                        value: kpis.activeBannedDevices ?? 0,
                        Icon: ShieldAlert,
                        targetTab: "devices",
                      },
                      {
                        label: L("إجراءات آخر 24 ساعة", "Actions (last 24h)"),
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
                    <p className="font-bold text-[var(--text)]">
                      {L("تلميح سريع للتصفح الهادئ:", "Quick tip for distraction-free browsing:")}
                    </p>
                    <p>
                      {L(
                        "أثناء تصفحك العادي للمجتمع أو المشاكل، لن ترى أزراراً مزعجة — فقط زر «•••» صغير على كل منشور أو مشكلة، وزر الدرع الصغير على بروفايل أي مستخدم لفتح نافذة التحكم المنظمة مباشرة.",
                        'While browsing Community or Issues normally, there are no intrusive admin buttons — just a subtle "•••" menu on each post or issue, and a shield icon on any user profile to open the moderation dialog directly.',
                      )}
                    </p>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: L("مشاكل قيد المراجعة", "Open issues"), value: kpis.openIssues ?? 0, Icon: Clock },
                    { label: L("بلاغات قيد المراجعة", "Pending reports"), value: kpis.pendingReports ?? 0, Icon: Flag },
                    { label: L("مشاكل تم حلها", "Resolved issues"), value: kpis.resolvedIssues ?? 0, Icon: CheckCircle2 },
                    { label: L("إجمالي البوستات", "Total posts"), value: kpis.totalPosts ?? 0, Icon: FileText },
                    { label: L("إجمالي التعليقات", "Total comments"), value: kpis.totalComments ?? 0, Icon: Activity },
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
                    placeholder={L(
                      "ابحث بالاسم أو @username أو البريد أو رقم الهاتف…",
                      "Search by name, @username, email, or phone…",
                    )}
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] ps-9 pe-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { key: "all", label: L("الكل", "All") },
                    { key: "restricted", label: L("المحظورون والمقيّدون", "Banned & Restricted") },
                    { key: "moderators", label: L("المشرفون", "Moderators") },
                    { key: "media_deleted", label: L("محذوفون من الميديا", "Removed from Media") },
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
                  {L("جاري تحميل قائمة الحسابات…", "Loading accounts…")}
                </div>
              ) : usersList.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)] rounded-2xl border border-dashed border-[var(--border)]">
                  {L("لا توجد حسابات مطابقة للبحث.", "No accounts match your search.")}
                </div>
              ) : (
                <div
                  tabIndex={0}
                  role="region"
                  aria-label={L("جدول المستخدمين والحظر", "Users and bans table")}
                  className="overflow-x-auto rounded-2xl border border-[var(--border)]"
                >
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-[var(--bg)] border-b border-[var(--border)] text-[var(--text-muted)]">
                        <th className="text-start py-2.5 px-3.5 font-bold">{L("الحساب", "Account")}</th>
                        <th className="text-start py-2.5 px-3 font-bold">{L("الدور", "Role")}</th>
                        <th className="text-start py-2.5 px-3 font-bold">{L("حالة الميديا", "Media status")}</th>
                        <th className="text-start py-2.5 px-3 font-bold">{L("النشاط / الأجهزة", "Activity / Devices")}</th>
                        <th className="text-end py-2.5 px-3.5 font-bold">{L("التحكم", "Actions")}</th>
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
                              {getRoleLabel(u.role, lang)}
                            </span>
                          </td>

                          <td className="py-3 px-3">
                            <div className="flex flex-wrap gap-1 max-w-[240px]">
                              {u.mediaDeletedAt && (
                                <span className="rounded-full bg-red-500/15 text-red-600 px-2 py-0.5 text-[10px] font-bold">
                                  {L("محذوف من الميديا", "Removed from Media")}
                                </span>
                              )}
                              {u.activeRestrictions?.length > 0 ? (
                                u.activeRestrictions.map((r) => (
                                  <span
                                    key={r.id}
                                    className="rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 px-2 py-0.5 text-[10px] font-bold"
                                  >
                                    {getRestrictionShortLabel(r.type)}
                                  </span>
                                ))
                              ) : !u.mediaDeletedAt ? (
                                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                                  {L("سليم", "Good standing")}
                                </span>
                              ) : null}
                            </div>
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap text-[11px] text-[var(--text-muted)] tabular-nums">
                            {u.counts.posts} {L("منشور", "posts")} · {u.counts.issues}{" "}
                            {L("مشكلة", "issues")} · {u.counts.devices} {L("جهاز", "devices")}
                          </td>

                          <td className="py-3 px-3.5 text-end whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openUserModeration?.(u.id)}
                              className="rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--accent)] hover:text-white hover:border-[var(--accent)] px-3 py-1.5 text-xs font-semibold cursor-pointer transition"
                            >
                              {u.isProtectedSuperAdmin
                                ? L("محمي", "Protected")
                                : L("إدارة", "Manage")}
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
                    { key: "open", label: L("لم تُحل بعد", "Open") },
                    { key: "resolved", label: L("تم الحل", "Resolved") },
                    { key: "all", label: L("الكل", "All") },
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
                  {L("فتح صفحة المشاكل العامة ←", "Open public Issues page →")}
                </Link>
              </div>

              {issuesLoading ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  {L("جاري تحميل المشاكل…", "Loading issues…")}
                </div>
              ) : issuesList.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)] rounded-2xl border border-dashed border-[var(--border)]">
                  {L("لا توجد مشاكل في هذا القسم حالياً.", "No issues in this section right now.")}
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
                    {
                      key: "PENDING",
                      label: L(
                        `قيد المراجعة (${reportCounts.PENDING ?? 0})`,
                        `Pending (${reportCounts.PENDING ?? 0})`,
                      ),
                    },
                    {
                      key: "REVIEWED",
                      label: L(
                        `تمت المراجعة (${reportCounts.REVIEWED ?? 0})`,
                        `Reviewed (${reportCounts.REVIEWED ?? 0})`,
                      ),
                    },
                    {
                      key: "RESOLVED",
                      label: L(
                        `تم اتخاذ إجراء (${reportCounts.RESOLVED ?? 0})`,
                        `Action taken (${reportCounts.RESOLVED ?? 0})`,
                      ),
                    },
                    {
                      key: "DISMISSED",
                      label: L(
                        `مرفوض (${reportCounts.DISMISSED ?? 0})`,
                        `Dismissed (${reportCounts.DISMISSED ?? 0})`,
                      ),
                    },
                    { key: "all", label: L("الكل", "All") },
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
                    { key: "all", label: L("الكل", "All") },
                    { key: "COMMENT", label: L("تعليقات", "Comments") },
                    { key: "POST", label: L("منشورات", "Posts") },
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
                  {L("جاري تحميل البلاغات…", "Loading reports…")}
                </div>
              ) : reportsList.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)] rounded-2xl border border-dashed border-[var(--border)]">
                  {L(
                    "لا توجد بلاغات مطابقة للتصفية الحالية.",
                    "No reports match the current filter.",
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {reportsList.map((r) => {
                    const reasonLabel = getReportReasonLabel(r.reason);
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
                                  {L("المبلّغ:", "Reporter:")}{" "}
                                  {r.reporter?.name || L("مستخدم", "User")}
                                </span>
                                {r.reporter?.username && (
                                  <span dir="ltr" className="text-[var(--text-subtle)]">
                                    @{r.reporter.username}
                                  </span>
                                )}
                                <span className="rounded-full bg-[var(--surface-muted)] px-2 py-0.5 text-[10px] font-semibold">
                                  {isComment
                                    ? L("بلاغ على تعليق", "Comment report")
                                    : L("بلاغ على منشور", "Post report")}
                                </span>
                              </div>
                              <div className="text-[11px] text-[var(--text-subtle)]">
                                {L("تاريخ البلاغ:", "Reported:")}{" "}
                                {formatShortDate(r.createdAt, isAr)} ·{" "}
                                {L("السبب:", "Reason:")} {reasonLabel}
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
                            {getReportStatusLabel(r.status)}
                          </span>
                        </div>

                        {r.details && (
                          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text-muted)]">
                            <span className="font-semibold text-[var(--text)]">
                              {L("تفاصيل البلاغ: ", "Report details: ")}
                            </span>
                            {r.details}
                          </div>
                        )}

                        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-subtle)]">
                            <span>
                              {L("صاحب المحتوى:", "Content author:")}{" "}
                              <strong className="text-[var(--text)]">
                                {targetAuthor?.name || L("غير متوفر", "Unavailable")}
                              </strong>
                              {targetAuthor?.username ? ` (@${targetAuthor.username})` : ""}
                            </span>
                            {r.post?.shareToken && (
                              <Link
                                href={`/s/${encodeURIComponent(r.post.shareToken)}`}
                                className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                              >
                                <ExternalLink className="h-3 w-3" />
                                <span>{L("عرض", "View")}</span>
                              </Link>
                            )}
                          </div>
                          <p className="text-xs text-[var(--text)] whitespace-pre-line break-words leading-relaxed">
                            {targetText ||
                              L("المحتوى محذوف أو غير متوفر", "Content deleted or unavailable")}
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
                            placeholder={L(
                              "ملاحظة المراجعة (اختياري)…",
                              "Review note (optional)…",
                            )}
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
                                {L("تمت المراجعة", "Mark Reviewed")}
                              </button>
                            )}
                            {r.status !== "RESOLVED" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleUpdateReportStatus(r.id, "RESOLVED")}
                                className="rounded-xl bg-emerald-600 text-white px-3 py-1.5 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                              >
                                {L("تم الحل", "Resolve")}
                              </button>
                            )}
                            {r.status !== "DISMISSED" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleUpdateReportStatus(r.id, "DISMISSED")}
                                className="rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--text-muted)] hover:bg-[var(--surface-hover)] disabled:opacity-50 cursor-pointer"
                              >
                                {L("رفض البلاغ", "Dismiss")}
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
                                <span>
                                  {isComment
                                    ? L("حذف التعليق", "Delete comment")
                                    : L("حذف المنشور", "Delete post")}
                                </span>
                              </button>
                            )}
                          </div>
                        </div>

                        {r.reviewedBy && (
                          <div className="text-[11px] text-[var(--text-subtle)]">
                            {L("آخر مراجعة بواسطة", "Last reviewed by")} {r.reviewedBy.name} ·{" "}
                            {formatShortDate(r.reviewedAt, isAr)}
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
                    placeholder={L(
                      "ابحث بنوع الجهاز، النظام، المتصفح، اليوزر، أو IP…",
                      "Search by device type, OS, browser, username, or IP…",
                    )}
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] ps-9 pe-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { key: "prior_ban", label: L("أجهزة لحسابات سبق حظرها", "Devices with prior bans") },
                    { key: "banned", label: L("الأجهزة المحظورة حالياً", "Currently banned devices") },
                    { key: "all", label: L("كل الأجهزة المسجلة", "All recorded devices") },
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
                  {L("جاري تحميل سجل الأجهزة…", "Loading device records…")}
                </div>
              ) : devicesList.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)] rounded-2xl border border-dashed border-[var(--border)]">
                  {L(
                    "لا توجد أجهزة مسجلة مطابقة لهذا الفلتر بعد.",
                    "No recorded devices match this filter yet.",
                  )}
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
                                {L("محظور من الميديا", "Banned from Media")}
                              </span>
                            )}
                            {d.hadPriorBan && (
                              <span className="rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 px-2 py-0.5 text-[10px] font-bold">
                                {L(`سوابق حظر (${d.banCount})`, `Prior bans (${d.banCount})`)}
                              </span>
                            )}
                            {d.isProtectedDevice && (
                              <span className="rounded-full bg-emerald-500/15 text-emerald-600 px-2 py-0.5 text-[10px] font-bold">
                                {L("جهاز سوبر أدمن محمي", "Protected Super Admin device")}
                              </span>
                            )}
                          </div>

                          <div className="text-[11px] text-[var(--text-subtle)] flex flex-wrap gap-2">
                            <span>
                              {L("الموديل:", "Model:")} {d.deviceModel}
                            </span>
                            <span dir="ltr">· IP: {d.lastIp || "—"}</span>
                            <span>
                              · {L("آخر نشاط:", "Last active:")}{" "}
                              {formatShortDate(d.lastSeenAt, isAr)}
                            </span>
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
                                    <span className="text-red-500 text-[10px]">
                                      {L("(محذوف)", "(deleted)")}
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          )}

                          {d.activeDeviceBan?.reason && (
                            <p className="text-[11px] text-red-500">
                              {L("سبب الحظر:", "Ban reason:")} {d.activeDeviceBan.reason} (
                              {L("ينتهي:", "Expires:")}{" "}
                              {d.activeDeviceBan.expiresAt
                                ? formatShortDate(d.activeDeviceBan.expiresAt, isAr)
                                : L("دائم", "Permanent")}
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
                            <span>{L("فك حظر الجهاز", "Unban device")}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setBanDeviceTarget(d)}
                            className="inline-flex items-center gap-1 rounded-xl bg-red-600/10 text-red-600 hover:bg-red-600 hover:text-white px-3 py-1.5 text-xs font-semibold cursor-pointer transition"
                          >
                            <Ban className="h-3.5 w-3.5" />
                            <span>{L("حظر الجهاز من الميديا", "Ban device from Media")}</span>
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
                    placeholder={L(
                      "ابحث باسم المشرف، @username، الجهاز، IP، أو المحتوى…",
                      "Search by moderator name, @username, device, IP, or content…",
                    )}
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] ps-9 pe-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <select
                  value={logActionFilter}
                  onChange={(e) => setLogActionFilter(e.target.value)}
                  aria-label={L("تصفية حسب نوع الإجراء", "Filter by action type")}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                >
                  <option value="all">{L("جميع الإجراءات", "All actions")}</option>
                  {Object.keys(AUDIT_ACTION_LABELS).map((k) => (
                    <option key={k} value={k}>
                      {getAuditActionLabel(k, lang)}
                    </option>
                  ))}
                </select>
              </div>

              {logsLoading && logsList.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  {L("جاري تحميل سجل الإجراءات…", "Loading audit logs…")}
                </div>
              ) : logsList.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)] rounded-2xl border border-dashed border-[var(--border)]">
                  {L(
                    "لا توجد إجراءات مسجلة بعد. كل إجراء يقوم به أي مشرف أو سوبر أدمن سيظهر هنا تلقائياً بالتفصيل الكامل.",
                    "No actions recorded yet. Every action performed by a Moderator or Super Admin will appear here automatically in full detail.",
                  )}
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
                            {getRoleLabel(log.actorRole, lang)}
                          </span>
                          <span className="rounded-full bg-[var(--surface-muted)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                            {getAuditActionLabel(log.action, lang)}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedLog(log)}
                          className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition"
                        >
                          {L("التفاصيل الكاملة", "Full details")}
                        </button>
                      </div>

                      <p className="text-xs sm:text-[13px] leading-relaxed text-[var(--text)] font-medium">
                        {formatAuditLogSentence(log, isAr, lang)}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-subtle)]">
                        <span>
                          {L("الجهاز:", "Device:")} {log.actorDeviceLabel}
                        </span>
                        <span>
                          · {L("التاريخ:", "Date:")}{" "}
                          {formatLogDate(log.createdAt, log.dateText, isAr)}
                        </span>
                        <span>
                          · {L("الساعة:", "Time:")}{" "}
                          {formatLogTime(log.createdAt, log.timeText, isAr)}
                        </span>
                        {log.actorIp && <span dir="ltr">· IP: {log.actorIp}</span>}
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
                        {logsFetchingMore
                          ? L("جاري التحميل…", "Loading…")
                          : L("تحميل سجلات أقدم", "Load older logs")}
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
        title={L("تفاصيل سجل الإجراء", "Audit Log Details")}
        subtitle={selectedLog ? getAuditActionLabel(selectedLog.action, lang) : null}
        maxWidthClass="max-w-lg"
      >
        {selectedLog && (
          <div className="p-5 space-y-4 text-xs">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3.5 leading-relaxed font-medium text-[var(--text)]">
              {formatAuditLogSentence(selectedLog, isAr, lang)}
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[
                {
                  label: L("المنفّذ", "Actor"),
                  value: `${selectedLog.actorName}${selectedLog.actorUsername ? ` (@${selectedLog.actorUsername})` : ""}`,
                },
                {
                  label: L("الصلاحية", "Role"),
                  value: getRoleLabel(selectedLog.actorRole, lang),
                },
                {
                  label: L("التاريخ", "Date"),
                  value: formatLogDate(selectedLog.createdAt, selectedLog.dateText, isAr),
                },
                {
                  label: L("الساعة", "Time"),
                  value: formatLogTime(selectedLog.createdAt, selectedLog.timeText, isAr),
                },
                {
                  label: L("الجهاز", "Device"),
                  value: selectedLog.actorDeviceLabel,
                },
                {
                  label: L("النظام / المتصفح", "OS / Browser"),
                  value: `${selectedLog.actorOs || "—"} / ${selectedLog.actorBrowser || "—"}`,
                },
                {
                  label: L("عنوان IP", "IP address"),
                  value: selectedLog.actorIp || "—",
                  ltr: true,
                },
                {
                  label: L("نوع الهدف", "Target type"),
                  value: selectedLog.targetType,
                },
              ].map(({ label, value, ltr }) => (
                <div
                  key={label}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/40 p-2.5"
                >
                  <dt className="text-[10px] text-[var(--text-subtle)]">{label}</dt>
                  <dd
                    dir={ltr ? "ltr" : undefined}
                    className="font-semibold text-[var(--text)] mt-0.5 break-words"
                  >
                    {value}
                  </dd>
                </div>
              ))}
            </dl>

            {selectedLog.targetSummary && (
              <div className="space-y-1">
                <div className="text-[11px] font-bold text-[var(--text-muted)]">
                  {L("ملخص المحتوى / الهدف", "Content / Target summary")}
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 whitespace-pre-wrap break-words">
                  {selectedLog.targetSummary}
                </div>
              </div>
            )}

            {selectedLog.detailsJson && Object.keys(selectedLog.detailsJson).length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-bold text-[var(--text-muted)]">
                  {L("بيانات إضافية مسجّلة", "Additional recorded metadata")}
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
                  {L("User-Agent الكامل", "Full User-Agent")}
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
