"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, ArrowDownRight, ArrowLeft, ArrowUpRight, Check, ShieldCheck, Star, X } from "lucide-react";
import type { GoogleReview, ReviewsStatus } from "@/lib/crm/reviews-types";
import "./reviews.css";

export type ReviewPreviewPayload = {
  review: GoogleReview;
  baseline: string;
  comment: string;
  kind: string;
};

type Props = {
  data: ReviewsStatus;
  review: GoogleReview;
  busy: boolean;
  actionError: string;
  notice: string;
  reviewPreview: ReviewPreviewPayload | null;
  uncertainOperation: boolean;
  onBack: () => void;
  onPost: (body: Record<string, unknown>, options?: { success?: string }) => Promise<boolean>;
  onClearPreview: () => void;
};

const ratingScores: Record<string, number> = { FIVE: 5, FOUR: 4, THREE: 3, TWO: 2, ONE: 1 };
const normalized = (value?: string) => (value || "").toLowerCase().replace(/[\s-]+/g, "_");
const dateLabel = (value?: string) => {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
};
export const reviewStars = (rating: string) => ratingScores[rating] || 0;

export default function CRMInboxReviewsPane({
  data,
  review,
  busy,
  actionError,
  notice,
  reviewPreview,
  uncertainOperation,
  onBack,
  onPost,
  onClearPreview,
}: Props) {
  const [draftKind, setDraftKind] = useState<"put" | "delete" | null>(null);
  const [replyText, setReplyText] = useState("");
  const [publicApproved, setPublicApproved] = useState(false);
  const [acceptConfirm, setAcceptConfirm] = useState(false);
  const [operationId, setOperationId] = useState("");

  useEffect(() => {
    setDraftKind(null);
    setReplyText("");
    setPublicApproved(false);
    setAcceptConfirm(false);
    setOperationId("");
    onClearPreview();
  }, [review.reviewId, onClearPreview]);

  const status = normalized(data.state);
  const connected = ["connected", "active", "authorized", "mapped"].includes(status);
  const providerConflict =
    ["conflict", "provider_conflict"].includes(status) || normalized(data.operation?.status) === "conflict";
  const conflict =
    uncertainOperation ||
    ["conflict", "provider_conflict", "needs_reconciliation"].includes(status) ||
    ["conflict", "unknown", "uncertain", "pending", "attempting"].includes(normalized(data.operation?.status));
  const managersOnly = data.can_manage === true;
  const canReply = data.can_reply === true && connected && !conflict;

  const reviewer = review.reviewer?.displayName || (review.reviewer?.isAnonymous ? "Anonymous reviewer" : "Google reviewer");
  const stars = reviewStars(review.starRating);

  const startDraft = (kind: "put" | "delete") => {
    setDraftKind(kind);
    setReplyText(kind === "put" ? review.reviewReply?.comment || "" : "");
    setPublicApproved(false);
    onClearPreview();
  };

  const requestPreview = async () => {
    if (!draftKind || !canReply || busy) return;
    if (draftKind === "put" && !replyText.trim()) return;
    setPublicApproved(false);
    await onPost({
      action: "preview",
      review_id: review.reviewId,
      kind: draftKind,
      ...(draftKind === "put" ? { comment: replyText } : {}),
    });
  };

  const confirmPublicAction = async () => {
    if (!reviewPreview || !publicApproved || !draftKind || !canReply || busy) return;
    const id = operationId || crypto.randomUUID();
    setOperationId(id);
    const ok = await onPost(
      {
        action: "reply",
        review_id: reviewPreview.review.reviewId,
        kind: reviewPreview.kind,
        comment: reviewPreview.comment,
        baseline: reviewPreview.baseline,
        operation_id: id,
        confirm_public: true,
      },
      { success: "Google’s current response matches this public action." },
    );
    if (ok) {
      setDraftKind(null);
      setReplyText("");
      setPublicApproved(false);
      setOperationId("");
    }
  };

  return (
    <div className="cx-review-pane" aria-label="Selected Google review">
      <header className="cx-review-pane-head">
        <div className="cx-review-pane-id">
          <button type="button" className="cx-icon cx-back" aria-label="Back to reviews" onClick={onBack}>
            <ArrowLeft size={18} />
          </button>
          <span className="cx-avatar" aria-hidden="true">
            {review.reviewer?.isAnonymous ? "A" : reviewer.slice(0, 1).toUpperCase()}
          </span>
          <div>
            <strong>{reviewer}</strong>
            <small>
              Reviewed {dateLabel(review.createTime)}
              {review.updateTime && review.updateTime !== review.createTime ? ` · Updated ${dateLabel(review.updateTime)}` : ""}
            </small>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className="cx-review-stars" aria-label={`${stars} out of 5 stars`}>
            {[1, 2, 3, 4, 5].map(n => (
              <Star key={n} size={14} fill={n <= stars ? "currentColor" : "none"} />
            ))}
            <span>{stars || "—"}/5</span>
          </span>
          <span className="cx-review-attribution">Google · Business Profile</span>
        </div>
      </header>

      {actionError && (
        <div className="crv-alert" role="alert">
          <AlertTriangle size={16} />
          <span>{actionError}</span>
        </div>
      )}
      {notice && (
        <div className="crv-notice" role="status">
          <Check size={16} />
          <span>{notice}</span>
        </div>
      )}

      {conflict && (
        <section className="crv-reconcile" aria-label="Uncertain public operation">
          <div>
            <strong>{providerConflict ? "Provider conflict needs confirmation" : "Public action needs reconciliation"}</strong>
            <p>The provider may have received the last request. Do not repeat it. Read Google’s current state before making a new change.</p>
          </div>
          <button
            className="crv-button quiet"
            type="button"
            disabled={busy || !managersOnly}
            onClick={() => void onPost({ action: "reconcile" })}
          >
            Reconcile status
          </button>
          {reviewPreview && (
            <blockquote className="crv-review-text">
              {reviewPreview.review.reviewReply?.comment ?? "Google currently shows no business response."}
            </blockquote>
          )}
          {providerConflict && (
            <div className="crv-confirm-row">
              <label>
                <input
                  type="checkbox"
                  checked={acceptConfirm}
                  onChange={e => setAcceptConfirm(e.target.checked)}
                />
                I reviewed Google’s current response and accept this state. This will not post anything.
              </label>
              <button
                className="crv-button danger"
                type="button"
                disabled={busy || !acceptConfirm || !managersOnly || !reviewPreview}
                onClick={() =>
                  void onPost(
                    { action: "accept_provider", confirm_public: true },
                    { success: "Provider state accepted. Any new reply requires a new preview and confirmation." },
                  )
                }
              >
                Accept provider state
              </button>
            </div>
          )}
        </section>
      )}

      <article className="cx-review-body-card">
        <div className="crv-response-status">
          <span className={`crv-response-badge ${review.reviewReply ? "replied" : "unreplied"}`}>
            {review.reviewReply ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
            {review.reviewReply ? "Responded" : "No response"}
          </span>
          {data.synthetic && <span className="crv-review-synthetic" style={{ marginTop: 0 }}>Synthetic preview record</span>}
          {review.reviewReply && <small>Response updated {dateLabel(review.reviewReply.updateTime)}</small>}
        </div>
        {review.comment ? (
          <p>{review.comment}</p>
        ) : (
          <p className="crv-no-comment">No written comment</p>
        )}
        {review.reviewReply && (
          <div className="crv-existing-response">
            <span className="crv-response-label">YOUR PUBLIC RESPONSE</span>
            <p>{review.reviewReply.comment}</p>
          </div>
        )}
        <footer className="crv-review-foot">
          <span>Google review · {review.reviewId}</span>
          {canReply && !draftKind && (
            <div className="crv-review-actions">
              <button type="button" className="crv-button primary small" onClick={() => startDraft("put")}>
                {review.reviewReply ? "Edit response" : "Reply"}
              </button>
              {review.reviewReply && (
                <button type="button" className="crv-button quiet small" onClick={() => startDraft("delete")}>
                  Remove response
                </button>
              )}
            </div>
          )}
        </footer>
      </article>

      {!canReply && !conflict && (
        <div className="crv-staff-note">
          <ShieldCheck size={16} />
          <span>
            {!managersOnly
              ? "Read-only staff access. Only a location manager can post or edit public Google review replies."
              : "Public review replies are currently unavailable until Google Business Profile readiness checks pass."}
          </span>
        </div>
      )}

      {draftKind && (
        <div className="crv-editor" role="region" aria-label="Public Google review reply composer">
          <div className="crv-editor-head">
            <div>
              <span className="crv-eyebrow">PROVIDER READ · NON-PUBLIC</span>
              <h3>
                {draftKind === "delete"
                  ? "Preview response removal"
                  : review.reviewReply
                    ? "Edit public response"
                    : "Write a public response"}
              </h3>
              <p>Preview reads Google’s current record and shows exactly what would be posted. Nothing is published until you confirm.</p>
            </div>
            <button
              type="button"
              className="crv-icon-button"
              aria-label="Close reply editor"
              onClick={() => {
                setDraftKind(null);
                setPublicApproved(false);
                onClearPreview();
              }}
            >
              <X size={18} />
            </button>
          </div>

          {draftKind === "put" ? (
            <label className="crv-reply-label">
              Your public response
              <textarea
                value={replyText}
                maxLength={4096}
                onChange={e => {
                  setReplyText(e.target.value);
                  setPublicApproved(false);
                  onClearPreview();
                }}
                placeholder="Write a thoughtful, specific public response…"
              />
            </label>
          ) : (
            <div className="crv-delete-note">
              <AlertTriangle size={16} />
              <p>This removes only your existing public response. It does not delete the customer’s review.</p>
            </div>
          )}

          <div className="crv-editor-actions">
            <button
              type="button"
              className="crv-button primary"
              disabled={busy || !canReply || (draftKind === "put" && !replyText.trim())}
              onClick={() => void requestPreview()}
            >
              {busy ? "Reading provider…" : "Preview before public action"}
            </button>
            <button
              type="button"
              className="crv-button quiet"
              disabled={busy}
              onClick={() => {
                setDraftKind(null);
                setPublicApproved(false);
                onClearPreview();
              }}
            >
              Cancel
            </button>
          </div>

          {reviewPreview && (
            <div className="crv-preview-review">
              <div className="crv-preview-alert">
                <ShieldCheck size={16} />
                <span>Provider read complete. Compare the exact existing response and intended public change before authorizing.</span>
              </div>
              <div className="crv-preview-columns">
                <div>
                  <span className="crv-eyebrow">EXISTING RESPONSE · EXACT</span>
                  <blockquote>{reviewPreview.review.reviewReply?.comment ?? "No existing response"}</blockquote>
                </div>
                <div>
                  <span className="crv-eyebrow">INTENDED PUBLIC RESPONSE · EXACT</span>
                  <blockquote>{reviewPreview.kind === "delete" ? "Remove the existing response" : reviewPreview.comment}</blockquote>
                </div>
              </div>
              <label className="crv-public-confirm">
                <input
                  type="checkbox"
                  checked={publicApproved}
                  onChange={e => setPublicApproved(e.target.checked)}
                />
                I authorize this specific{" "}
                {reviewPreview.kind === "delete"
                  ? "public response removal"
                  : review.reviewReply
                    ? "public response edit"
                    : "public response"}{" "}
                for this review. I have checked both exact texts above.
              </label>
              <button
                type="button"
                className={reviewPreview.kind === "delete" ? "crv-button danger" : "crv-button primary"}
                disabled={busy || !publicApproved || !canReply || conflict}
                onClick={() => void confirmPublicAction()}
              >
                {busy
                  ? "Sending…"
                  : reviewPreview.kind === "delete"
                    ? "Confirm public response removal"
                    : "Post public response"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
