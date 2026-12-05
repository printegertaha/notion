"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Globe,
  Link2,
  Lock,
  Mail,
  Shield,
  Star,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { useMediaStatus } from "@/components/community/MediaStatusContext.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import PostCard from "@/components/community/PostCard.jsx";
import EditProfileModal from "@/components/community/EditProfileModal.jsx";
import CreatePostModal from "@/components/community/CreatePostModal.jsx";
import { formatRelativeTimeAr, getPrivacyLabelAr } from "@/components/community/timeAgoAr.js";
import { buildAuthRedirectUrl } from "@/lib/community/pendingIntent.js";

/**
 * Threads.com-style Profile Page:
 * - Single elevated surface (`rounded-3xl`) matching Threads desktop column
 * - Clean identity header (Name + @username + subtle privacy badge on start, 84px Avatar on end)
 * - Breathable bio + calm inline followers/following meta row
 * - Full-width "تعديل الملف الشخصي" button (opens inline Threads EditProfileModal) or Follow + Message buttons
 * - Crisp full-width underline Tabs (الملفات | البوستات | إحصائياتي)
 * - Quick "شارك ملخصاً أو فكرة…" compose prompt for owner
 */
export default function CommunityProfilePage({ params }) {
  const { username } = use(params);
  const router = useRouter();
  const { user } = useApp();
  const { status: mediaStatus, openUserModeration } = useMediaStatus();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState("files");
  const [editOpen, setEditOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [copiedProfile, setCopiedProfile] = useState(false);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: communityQueryKeys.profile(username),
    queryFn: async () => {
      const res = await fetch(
        `/api/community/profile/${encodeURIComponent(username)}`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error("NOT_FOUND");
      return res.json();
    },
  });

  const isOwner = Boolean(data?.isOwner);
  const profile = data?.profile || null;

  const { data: analytics, refetch: refetchAnalytics } = useQuery({
    queryKey: communityQueryKeys.analytics(),
    enabled: Boolean(isOwner && tab === "analytics"),
    queryFn: async () => {
      const res = await fetch("/api/community/analytics", { cache: "no-store" });
      if (!res.ok) throw new Error("FAILED");
      return res.json();
    },
  });

  // Deduplicated profile view tracking after 2s
  useEffect(() => {
    if (!profile?.id || isOwner) return undefined;
    const key = `nosha_viewed:PROFILE:${profile.id}`;
    try {
      if (window.sessionStorage.getItem(key)) return undefined;
    } catch {
      // ignore
    }
    const tid = setTimeout(() => {
      try {
        window.sessionStorage.setItem(key, "1");
      } catch {
        // ignore
      }
      fetch("/api/community/views", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetType: "PROFILE", targetId: profile.id }),
      }).catch(() => {});
    }, 2000);
    return () => clearTimeout(tid);
  }, [isOwner, profile?.id]);

  async function handleFollowToggle() {
    if (!profile?.id) return;
    if (!user) {
      router.push(
        buildAuthRedirectUrl({
          next: `/community/u/${encodeURIComponent(username)}`,
          intent: "follow",
        }),
      );
      return;
    }
    const res = await fetch("/api/community/follow", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUserId: profile.id }),
    });
    if (res.ok) {
      await refetch();
    }
  }

  async function handleFollowRequestDecision(followId, action) {
    const res = await fetch(`/api/community/follow/${encodeURIComponent(followId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (res.ok) {
      await Promise.all([
        refetch(),
        refetchAnalytics(),
        queryClient.invalidateQueries({ queryKey: communityQueryKeys.unreadSummary() }),
      ]);
    }
  }

  if (isLoading) {
    return (
      <div className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] p-6 space-y-5 animate-pulse">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2.5 flex-1">
            <div className="h-6 w-40 rounded-lg bg-[var(--surface-muted)]" />
            <div className="h-3.5 w-24 rounded bg-[var(--surface-muted)]" />
          </div>
          <div className="h-20 w-20 rounded-full bg-[var(--surface-muted)]" />
        </div>
        <div className="h-9 w-full rounded-xl bg-[var(--surface-muted)]" />
      </div>
    );
  }

  if (isError || !profile) {
    return (
      <div className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] p-12 text-center space-y-3">
        <Lock className="h-8 w-8 mx-auto text-[var(--text-subtle)]" />
        <h1 className="text-base font-bold">هذا الملف الشخصي غير متاح</h1>
        <p className="text-xs text-[var(--text-muted)]">
          قد يكون المعرّف غير صحيح أو أن صاحب الحساب يفضّل وضع «مذاكرة فقط».
        </p>
        <Link
          href="/community"
          className="inline-block rounded-xl bg-[var(--text)] text-[var(--bg)] px-4 py-2 text-xs font-semibold"
        >
          العودة للرئيسية
        </Link>
      </div>
    );
  }

  const allPosts = data.posts || [];
  const filePosts = allPosts.filter((p) => p.type !== "TEXT_POST");
  const textPosts = allPosts.filter((p) => p.type === "TEXT_POST");

  return (
    <>
      <div className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] overflow-hidden min-h-[76vh]">
        {/* Threads Top Profile Header */}
        <section className="px-6 pt-6 pb-4 space-y-4">
          {/* Row 1: Identity (Start) + 84px Avatar (End) */}
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-1 pt-1">
              <h1 className="text-[24px] font-bold tracking-tight leading-snug truncate">
                {profile.name}
              </h1>

              <div className="flex items-center gap-2 flex-wrap">
                <span
                  dir="ltr"
                  className="inline-block text-[14px] text-[var(--text)] font-normal"
                >
                  @{profile.username}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                  {profile.accountPrivacy === "PRIVATE" ? (
                    <Lock className="h-2.5 w-2.5" />
                  ) : profile.accountPrivacy === "SOLO" ? (
                    <EyeOff className="h-2.5 w-2.5" />
                  ) : (
                    <Globe className="h-2.5 w-2.5" />
                  )}
                  <span>{getPrivacyLabelAr(profile.accountPrivacy)}</span>
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => isOwner && setEditOpen(true)}
              className={`shrink-0 rounded-full ${isOwner ? "cursor-pointer hover:opacity-90 transition" : "cursor-default"}`}
              title={isOwner ? "تعديل الملف الشخصي" : profile.name}
            >
              <CommunityAvatar user={profile} size={84} />
            </button>
          </div>

          {/* Row 2: Bio */}
          {profile.bio && (
            <p className="text-[14.5px] text-[var(--text)] leading-relaxed whitespace-pre-line">
              {profile.bio}
            </p>
          )}

          {/* Row 3: Threads Calm Inline Meta Row + Copy Link */}
          <div className="flex items-center justify-between gap-2 text-[13.5px] text-[var(--text-muted)]">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span>
                <strong className="font-semibold text-[var(--text)] tabular-nums">
                  {profile.followersCount || 0}
                </strong>{" "}
                متابع
              </span>
              <span>·</span>
              <span>
                <strong className="font-semibold text-[var(--text)] tabular-nums">
                  {profile.followingCount || 0}
                </strong>{" "}
                يتابع
              </span>
              <span>·</span>
              <span>
                <strong className="font-semibold text-[var(--text)] tabular-nums">
                  {profile.publicPostsCount || 0}
                </strong>{" "}
                منشور
              </span>
            </div>

            <div className="flex items-center gap-1">
              {mediaStatus?.isSuperAdmin && !isOwner && openUserModeration && (
                <button
                  type="button"
                  onClick={() => openUserModeration(profile.id)}
                  title="إدارة الحساب (Super Admin)"
                  aria-label="إدارة الحساب"
                  className="h-8 w-8 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-emerald-600 hover:bg-emerald-500/10 transition cursor-pointer"
                >
                  <Shield className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard
                    ?.writeText(window.location.href)
                    .catch(() => {});
                  setCopiedProfile(true);
                  setTimeout(() => setCopiedProfile(false), 1800);
                }}
                title="نسخ رابط البروفايل"
                className="h-8 w-8 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
              >
                {copiedProfile ? (
                  <Check className="h-4 w-4 text-emerald-500" />
                ) : (
                  <Link2 className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {/* Row 4: Full-Width Threads Action Buttons */}
          <div className="flex items-center gap-2.5 pt-1">
            {isOwner ? (
              <>
                <button
                  type="button"
                  onClick={() => setEditOpen(true)}
                  className="flex-1 rounded-xl border border-[var(--border-strong,var(--border))] py-2 text-[13.5px] font-semibold text-[var(--text)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
                >
                  تعديل الملف الشخصي
                </button>
                <Link
                  href="/community/settings"
                  className="rounded-xl border border-[var(--border-strong,var(--border))] px-4 py-2 text-[13.5px] font-semibold text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition"
                >
                  الخصوصية
                </Link>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleFollowToggle}
                  className={`flex-1 rounded-xl py-2 text-[13.5px] font-semibold transition cursor-pointer ${
                    data.followStatus === "ACCEPTED"
                      ? "border border-[var(--border-strong,var(--border))] text-[var(--text)] hover:bg-[var(--surface-hover)]"
                      : data.followStatus === "PENDING"
                        ? "border border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-muted)]"
                        : "bg-[var(--text)] text-[var(--bg)] hover:opacity-90"
                  }`}
                >
                  {data.followStatus === "ACCEPTED"
                    ? "تتابعه"
                    : data.followStatus === "PENDING"
                      ? "تم إرسال الطلب"
                      : profile.accountPrivacy === "PRIVATE"
                        ? "طلب متابعة"
                        : "متابعة"}
                </button>

                {(!data.locked || data.followStatus === "ACCEPTED") && (
                  <Link
                    href={`/community/messages?to=${encodeURIComponent(profile.id)}&name=${encodeURIComponent(profile.name)}`}
                    className="flex-1 rounded-xl border border-[var(--border-strong,var(--border))] py-2 text-[13.5px] font-semibold text-center text-[var(--text)] hover:bg-[var(--surface-hover)] transition inline-flex items-center justify-center gap-1.5"
                  >
                    <Mail className="h-3.5 w-3.5" />
                    <span>مراسلة</span>
                  </Link>
                )}
              </>
            )}
          </div>
        </section>

        {/* Locked PRIVATE State */}
        {data.locked ? (
          <section className="border-t border-[var(--border)] px-6 py-14 text-center space-y-2.5">
            <Lock className="h-7 w-7 mx-auto text-[var(--text-subtle)]" />
            <h2 className="text-sm font-bold">هذا الملف الشخصي خاص</h2>
            <p className="text-xs text-[var(--text-muted)] max-w-xs mx-auto leading-relaxed">
              أرسل طلب متابعة، وبمجرد قبول {profile.name} ستتمكن من مشاهدة ملفاته ومنشوراته.
            </p>
          </section>
        ) : (
          <>
            {/* Threads Full-Width Underline Tabs */}
            <div className="grid grid-cols-2 sm:flex border-b border-[var(--border)]">
              {[
                { key: "files", label: "الملفات", count: filePosts.length },
                { key: "posts", label: "البوستات", count: textPosts.length },
                ...(isOwner
                  ? [
                      {
                        key: "analytics",
                        label: "إحصائياتي",
                        badge: data.pendingRequestsCount || 0,
                      },
                    ]
                  : []),
              ].map((tItem) => {
                const active = tab === tItem.key;
                return (
                  <button
                    key={tItem.key}
                    type="button"
                    onClick={() => setTab(tItem.key)}
                    className={`flex-1 relative py-3 text-[13.5px] font-semibold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                      active
                        ? "text-[var(--text)]"
                        : "text-[var(--text-subtle)] hover:text-[var(--text-muted)]"
                    }`}
                  >
                    <span>{tItem.label}</span>
                    {typeof tItem.count === "number" && tItem.count > 0 && (
                      <span className="text-xs opacity-65 tabular-nums">
                        ({tItem.count})
                      </span>
                    )}
                    {tItem.badge > 0 && (
                      <span className="h-4 min-w-[16px] px-1 rounded-full bg-red-500 text-white text-[10px] inline-flex items-center justify-center">
                        {tItem.badge}
                      </span>
                    )}
                    {active && (
                      <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[var(--text)] rounded-full" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Threads Owner Quick Compose Bar ("ما الجديد؟") */}
            {isOwner && tab !== "analytics" && mediaStatus?.canPost !== false && (
              <div
                onClick={() => setComposerOpen(true)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && setComposerOpen(true)}
                className="px-6 py-4 border-b border-[var(--border)] flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--surface-hover)]/40 transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <CommunityAvatar user={profile} size={36} />
                  <span className="text-sm text-[var(--text-subtle)] truncate">
                    شارك ملخصاً من نوشه أو فكرة جديدة…
                  </span>
                </div>
                <span className="shrink-0 rounded-xl border border-[var(--border)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text)]">
                  نشر
                </span>
              </div>
            )}

            {/* Tab 1: Files */}
            {tab === "files" && (
              <div className="p-4 sm:p-5 space-y-3">
                {filePosts.length === 0 ? (
                  <div className="py-12 text-center space-y-2">
                    <FileText className="h-7 w-7 mx-auto text-[var(--text-subtle)] opacity-60" />
                    <p className="text-sm font-medium text-[var(--text-muted)]">
                      لا توجد ملفات منشورة بعد
                    </p>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => setComposerOpen(true)}
                        className="mt-1 inline-flex items-center rounded-xl border border-[var(--border)] px-4 py-1.5 text-xs font-semibold hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        شارك أول ملف من نوشه
                      </button>
                    )}
                  </div>
                ) : (
                  filePosts.map((p) => (
                    <PostCard
                      key={p.id}
                      post={p}
                      onDeletePost={() => refetch()}
                      onMutatePost={() => refetch()}
                    />
                  ))
                )}
              </div>
            )}

            {/* Tab 2: Text Posts */}
            {tab === "posts" && (
              <div className="p-4 sm:p-5 space-y-3">
                {textPosts.length === 0 ? (
                  <div className="py-12 text-center text-sm text-[var(--text-muted)]">
                    لا توجد بوستات نصية بعد.
                  </div>
                ) : (
                  textPosts.map((p) => (
                    <PostCard
                      key={p.id}
                      post={p}
                      onDeletePost={() => refetch()}
                      onMutatePost={() => refetch()}
                    />
                  ))
                )}
              </div>
            )}

            {/* Tab 3: Owner-only Analytics */}
            {tab === "analytics" && isOwner && (
              <div className="p-5 space-y-5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    {
                      label: "زيارات البروفايل",
                      value: analytics?.kpis?.profileViewsCount ?? 0,
                      Icon: Eye,
                    },
                    {
                      label: "إجمالي النسخ",
                      value: analytics?.kpis?.totalForksCount ?? 0,
                      Icon: Copy,
                    },
                    {
                      label: "متوسط التقييم",
                      value: analytics?.kpis?.ratingCount
                        ? `${analytics.kpis.ratingAvg} ★`
                        : "—",
                      Icon: Star,
                    },
                    {
                      label: "الملفات المنشورة",
                      value: analytics?.kpis?.publicPostsCount ?? 0,
                      Icon: FileText,
                    },
                  ].map(({ label, value, Icon }) => (
                    <div
                      key={label}
                      className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3.5 space-y-1"
                    >
                      <Icon className="h-4 w-4 text-[var(--text-muted)]" />
                      <div className="text-lg font-bold tabular-nums">{value}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{label}</div>
                    </div>
                  ))}
                </div>

                {analytics?.pendingFollows?.length > 0 && (
                  <section className="space-y-2.5">
                    <h2 className="text-xs font-bold text-[var(--text-muted)]">
                      طلبات المتابعة ({analytics.pendingFollows.length})
                    </h2>
                    <div className="rounded-2xl border border-[var(--border)] divide-y divide-[var(--border)] overflow-hidden">
                      {analytics.pendingFollows.map((req) => (
                        <div
                          key={req.id}
                          className="flex items-center justify-between gap-2 p-3 bg-[var(--bg)]/40"
                        >
                          <Link
                            href={`/community/u/${encodeURIComponent(req.follower?.username || "")}`}
                            className="flex items-center gap-2.5 min-w-0"
                          >
                            <CommunityAvatar user={req.follower} size={34} />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold truncate">
                                {req.follower?.name}
                              </div>
                              <div dir="ltr" className="inline-block text-[11px] text-[var(--text-subtle)]">
                                @{req.follower?.username}
                              </div>
                            </div>
                          </Link>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleFollowRequestDecision(req.id, "ACCEPT")}
                              className="inline-flex items-center gap-1 rounded-lg bg-[var(--text)] text-[var(--bg)] px-3 py-1 text-xs font-semibold cursor-pointer"
                            >
                              <Check className="h-3 w-3" />
                              <span>قبول</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleFollowRequestDecision(req.id, "REJECT")}
                              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--text-muted)] cursor-pointer"
                            >
                              <X className="h-3 w-3" />
                              <span>رفض</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                <section className="space-y-2.5">
                  <h2 className="text-xs font-bold text-[var(--text-muted)]">
                    من نسخ ملفاتي ({analytics?.forks?.length || 0})
                  </h2>
                  {!analytics?.forks?.length ? (
                    <p className="text-xs text-[var(--text-subtle)] py-2">
                      لم ينسخ أحد ملفاتك بعد.
                    </p>
                  ) : (
                    <div className="rounded-2xl border border-[var(--border)] divide-y divide-[var(--border)]">
                      {analytics.forks.map((f) => (
                        <div
                          key={f.id}
                          className="p-3 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <CommunityAvatar user={f.forkedBy} size={30} />
                            <div className="min-w-0">
                              <span className="font-semibold">{f.forkedBy?.name}</span>{" "}
                              <span className="text-[var(--text-muted)]">نسخ</span>{" "}
                              <span className="font-medium">«{f.sourceTitle}»</span>
                            </div>
                          </div>
                          <span className="text-[11px] text-[var(--text-subtle)] shrink-0">
                            {formatRelativeTimeAr(f.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="space-y-2.5">
                  <h2 className="text-xs font-bold text-[var(--text-muted)]">
                    الزوار الأخيرون ({analytics?.views?.length || 0})
                  </h2>
                  {!analytics?.views?.length ? (
                    <p className="text-xs text-[var(--text-subtle)] py-2">
                      لا توجد زيارات مسجلة حتى الآن.
                    </p>
                  ) : (
                    <div className="rounded-2xl border border-[var(--border)] divide-y divide-[var(--border)]">
                      {analytics.views.map((v) => (
                        <div
                          key={v.id}
                          className="p-3 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <CommunityAvatar
                              user={v.viewer || { name: "زائر" }}
                              size={28}
                            />
                            <div className="min-w-0">
                              <span className="font-semibold">
                                {v.viewer ? v.viewer.name : "زائر غير مسجل"}
                              </span>{" "}
                              <span className="text-[var(--text-muted)]">
                                {v.targetType === "PROFILE"
                                  ? "زار ملفك الشخصي"
                                  : "اطّلع على أحد ملفاتك"}
                              </span>
                            </div>
                          </div>
                          <span className="text-[11px] text-[var(--text-subtle)] shrink-0">
                            {formatRelativeTimeAr(v.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}
          </>
        )}
      </div>

      <EditProfileModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        onSaved={() => refetch()}
      />

      <CreatePostModal
        open={composerOpen}
        onClose={() => {
          setComposerOpen(false);
          void refetch();
        }}
      />
    </>
  );
}
