-- Defense-in-depth Row Level Security for Supabase Data API
-- Note: Nosha uses Better Auth (NOT Supabase Auth / auth.uid()), so auth.uid() is NULL.
-- Database access happens exclusively via server-side Next.js routes using Prisma + ownerId scoping.
-- Enabling RLS on ALL 18 public tables with a deny-all policy blocks accidental PostgREST/anon key exposure.

ALTER TABLE "user" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "account" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "verification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rateLimit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rate_limit_bucket" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "page" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "page_document" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "popup_document" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "database" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "database_property" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "database_view" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "database_relation_value" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_reference" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "page_link" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "page_version" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sync_op_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "share_link" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "community_post" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "follow" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rating" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bookmark" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fork_record" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "view_event" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "conversation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "direct_message" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "issue_report" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "issue_report_image" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "community_comment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "comment_edit_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "content_report" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "media_restriction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_device" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "banned_device" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "admin_audit_log" ENABLE ROW LEVEL SECURITY;

-- Deny all direct PostgREST access for anon/authenticated Supabase roles
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'user','session','account','verification','rateLimit','rate_limit_bucket',
    'page','page_document','popup_document','database','database_property',
    'database_view','database_relation_value','asset','asset_reference',
    'page_link','page_version','sync_op_log','share_link','community_post',
    'follow','rating','bookmark','fork_record','view_event','conversation',
    'direct_message','notification','issue_report','issue_report_image',
    'community_comment','comment_edit_history','content_report','media_restriction','user_device','banned_device',
    'admin_audit_log'
  ])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS nosha_deny_public ON %I', t);
    EXECUTE format('CREATE POLICY nosha_deny_public ON %I FOR ALL TO PUBLIC USING (false) WITH CHECK (false)', t);
  END LOOP;
END $$;
