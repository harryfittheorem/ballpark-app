import { ownerPage } from '@/lib/owner/scope';
/**
 * Admin training videos catalog (v0.7 task #121).
 *
 * Lists every row in the admin's tenant (drafts included) with
 * publish, feature, edit, and delete server-action buttons. Supports
 * category + status filtering via search params (?category=hitting&status=draft).
 */
import Link from "next/link";
import { Card, CardSectionLabel } from "@/components/ui/Card";
import { Film, Pencil, Plus } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button, LinkButton } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice, StaffPage, StaffPageHeader, StaffSection } from "@/components/staff/StaffUI";
import { createClient } from "@/lib/supabase/server";
import {
  togglePublishTrainingVideo,
  toggleFeaturedTrainingVideo,
  deleteTrainingVideo,
} from "./actions";

type Row = {
  id: string;
  title: string;
  category: string;
  level: string;
  coach_name: string | null;
  duration_sec: number | null;
  view_count: number;
  featured: boolean;
  published_at: string | null;
  mux_playback_id: string;
  created_at: string;
};

const CATEGORIES = ["hitting", "mlb_player"] as const;
const CATEGORY_LABELS: Record<string, string> = {
  all: "All",
  hitting: "Hitting",
  mlb_player: "MLB Player Videos",
  mental: "Mental (Legacy)",
  situational: "Situational (Legacy)",
  fielding: "Fielding (Legacy)",
};
const STATUSES = ["all", "published", "draft", "featured"] as const;
type Status = (typeof STATUSES)[number];

function categoryLabel(cat: string): string {
  return CATEGORY_LABELS[cat] ?? cat;
}

function fmtDuration(sec: number | null): string {
  if (!sec || sec <= 0) return "—";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function buildHref(params: { category?: string; status?: string }): string {
  const sp = new URLSearchParams();
  if (params.category && params.category !== "all") sp.set("category", params.category);
  if (params.status && params.status !== "all") sp.set("status", params.status);
  const qs = sp.toString();
  return qs ? `/admin/training-videos?${qs}` : "/admin/training-videos";
}

async function AdminTrainingVideosPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; category?: string; status?: string }>;
}) {
  const sp = await searchParams;
  const supabase = await createClient();

  const activeCategory =
    sp.category && (CATEGORIES as readonly string[]).includes(sp.category)
      ? sp.category
      : "all";
  const activeStatus: Status =
    sp.status && (STATUSES as readonly string[]).includes(sp.status)
      ? (sp.status as Status)
      : "all";

  let q = supabase
    .from("training_videos")
    .select(
      "id, title, category, level, coach_name, duration_sec, view_count, featured, published_at, mux_playback_id, created_at",
    )
    .order("created_at", { ascending: false });
  if (activeCategory !== "all") q = q.eq("category", activeCategory);
  if (activeStatus === "published") q = q.not("published_at", "is", null);
  if (activeStatus === "draft") q = q.is("published_at", null);
  if (activeStatus === "featured") q = q.eq("featured", true);

  const { data, error } = await q;
  const rows = (data ?? []) as Row[];

  return (
    <StaffPage>
      <StaffPageHeader
        back={{ href: "/admin", label: "Back to admin" }}
        eyebrow="Drills catalog"
        title="Training videos"
        description="HQ-curated hitting drills and MLB Player Videos. Parents and athletes see published Hitting and MLB Player Videos in the Drills tab."
        actions={<LinkButton href="/admin/training-videos/new" icon={<Plus size={15} aria-hidden="true" />}>New video</LinkButton>}
      />

      {/* Filters */}
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="st-eyebrow m-0 w-20">Category</span>
          <div className="st-chips">
            {(["all", ...CATEGORIES] as const).map((c) => (
              <Link
                key={c}
                href={buildHref({ category: c, status: activeStatus })}
                aria-current={activeCategory === c ? "page" : undefined}
                className="st-chip"
              >
                {categoryLabel(c)}
              </Link>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="st-eyebrow m-0 w-20">Status</span>
          <div className="st-chips">
            {STATUSES.map((s) => (
              <Link
                key={s}
                href={buildHref({ category: activeCategory, status: s })}
                aria-current={activeStatus === s ? "page" : undefined}
                className="st-chip capitalize"
              >
                {s}
              </Link>
            ))}
          </div>
        </div>
      </div>

      {sp.error ? <Notice tone="danger">{sp.error}</Notice> : null}
      {error ? <Notice tone="danger">Failed to load videos: {error.message}</Notice> : null}

      {rows.length === 0 ? (
        <EmptyState icon={<Film size={20} />} title="No training videos match this filter.">
          {activeCategory === "all" && activeStatus === "all"
            ? "Click + New video to add the first one."
            : "Clear filters above or add a new video."}
        </EmptyState>
      ) : (
        <StaffSection title="Catalog" count={rows.length}>
          <Card padding="none" className="overflow-hidden">
            <ul className="st-list">
              {rows.map((r) => (
                <li key={r.id} className="st-row is-hoverable flex-col gap-3 md:flex-row md:items-center">
                  <div className="flex min-w-0 flex-1 items-start gap-4">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`https://image.mux.com/${r.mux_playback_id}/thumbnail.jpg?width=240&time=2`}
                      alt=""
                      loading="lazy"
                      className="st-thumb"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardSectionLabel>
                          {categoryLabel(r.category)} · {r.level}
                        </CardSectionLabel>
                        {r.published_at ? (
                          <Badge tone="success" pill dot>Published</Badge>
                        ) : (
                          <Badge tone="neutral" pill>Draft</Badge>
                        )}
                        {r.featured ? <Badge tone="accent" pill>Featured</Badge> : null}
                      </div>
                      <h3 className="st-row-title mt-1 text-base">{r.title}</h3>
                      <p className="st-row-meta">
                        {fmtDuration(r.duration_sec)}
                        {r.coach_name ? ` · ${r.coach_name}` : ""}
                        {` · ${r.view_count.toLocaleString()} views`}
                      </p>
                      <p className="m-0 mt-1 truncate font-mono text-xs text-fg-3" title={r.mux_playback_id}>
                        {r.mux_playback_id}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <LinkButton href={`/admin/training-videos/${r.id}/edit`} variant="secondary" size="sm" icon={<Pencil size={13} aria-hidden="true" />}>
                      Edit
                    </LinkButton>
                    <form action={togglePublishTrainingVideo}>
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="publish" value={r.published_at ? "false" : "true"} />
                      <Button type="submit" variant="secondary" size="sm">
                        {r.published_at ? "Unpublish" : "Publish"}
                      </Button>
                    </form>
                    <form action={toggleFeaturedTrainingVideo}>
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="featured" value={r.featured ? "false" : "true"} />
                      <Button type="submit" variant="ghost" size="sm">
                        {r.featured ? "Unfeature" : "Feature"}
                      </Button>
                    </form>
                    <form action={deleteTrainingVideo}>
                      <input type="hidden" name="id" value={r.id} />
                      <Button type="submit" variant="danger" size="sm">
                        Delete
                      </Button>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </StaffSection>
      )}
    </StaffPage>
  );
}

export default ownerPage(AdminTrainingVideosPage);
