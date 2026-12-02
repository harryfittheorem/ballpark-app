"use client";

import { useActionState, useState, useTransition } from "react";

import { CheckCircle2, ChevronDown, Download, FileSignature, Send } from "lucide-react";

import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input, TextArea } from "@/components/ui/Input";
import { Initials } from "@/components/staff/StaffUI";
import { exportCsv } from "@/lib/exportCsv";

import { publishNewWaiverVersion, sendWaiverReminder } from "./actions";

export type WaiverRow = {
  family_id: string;
  parent_first_name: string;
  parent_last_name: string;
  parent_email: string;
  signed_at: string | null;
  app_version: string | null;
  waiver_version: number | null;
  status: "signed" | "unsigned" | "outdated";
};

type Props = {
  rows: WaiverRow[];
  activeVersion: number | null;
  activeWaiverBodyText: string | null;
  activeWaiverEffectiveDate: string | null;
};

type Filter = "all" | "signed" | "unsigned" | "outdated";

const STATUS_TONES: Record<WaiverRow["status"], BadgeTone> = {
  signed: "success",
  unsigned: "danger",
  outdated: "warning",
};

const STATUS_LABELS: Record<WaiverRow["status"], string> = {
  signed: "Signed",
  unsigned: "Not signed",
  outdated: "Outdated",
};

function ReminderButton({ familyId, email }: { familyId: string; email: string }) {
  const [isPending, startTransition] = useTransition();
  const [result, setResult] = useState<{ ok?: boolean; error?: string } | null>(null);

  function handleClick() {
    startTransition(async () => {
      const res = await sendWaiverReminder(familyId);
      setResult(res);
      if (res.ok) {
        setTimeout(() => setResult(null), 4000);
      }
    });
  }

  if (result?.ok) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-success" role="status">
        <CheckCircle2 size={14} aria-hidden="true" />
        Reminder sent to {email}
      </span>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={handleClick}
        loading={isPending}
        loadingLabel="Sending…"
        icon={<Send size={13} aria-hidden="true" />}
      >
        Send Reminder
      </Button>
      {result?.error && (
        <span className="text-xs text-danger" role="alert">{result.error}</span>
      )}
    </div>
  );
}

function ContractEditor({
  bodyText,
  effectiveDate,
}: {
  bodyText: string | null;
  effectiveDate: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, isPending] = useActionState(publishNewWaiverVersion, null);

  return (
    <div>
      <Button
        type="button"
        variant="secondary"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        icon={<ChevronDown size={15} aria-hidden="true" className={`transition-transform ${open ? "rotate-180" : ""}`} />}
      >
        {open ? "Close editor" : "Edit contract template"}
      </Button>

      {open && (
        <Card accent padding="lg" className="mt-3 grid gap-4">
          <div>
            <p className="ui-card-title">
              Contract Template Editor
            </p>
            <p className="ui-card-subtitle">
              Publishing a new version marks all previously-signed families as
              &ldquo;Outdated&rdquo; &mdash; they will be prompted to re-sign in the app.
            </p>
          </div>

          <form action={formAction} className="grid gap-4">
            <div className="max-w-[240px]">
              <Input
                id="waiver-effective-date"
                type="date"
                name="effective_date"
                label="Effective date"
                defaultValue={effectiveDate ?? new Date().toISOString().slice(0, 10)}
              />
            </div>

            <TextArea
              id="waiver-body-text"
              name="body_text"
              label="Contract body text"
              defaultValue={bodyText ?? ""}
              rows={24}
              required
              className="font-mono text-xs leading-relaxed"
            />

            {state?.error && (
              <div className="st-notice st-notice--danger" role="alert">
                {state.error}
              </div>
            )}

            {state?.ok && (
              <div className="st-notice st-notice--success" role="status">
                Published as v{state.version}. Families will be prompted to
                re-sign in the app.
              </div>
            )}

            <div className="st-form-foot">
              <Button type="submit" loading={isPending} loadingLabel="Publishing…">
                Publish new version
              </Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}

export function WaiversClient({
  rows,
  activeVersion,
  activeWaiverBodyText,
  activeWaiverEffectiveDate,
}: Props) {
  const [filter, setFilter] = useState<Filter>("all");

  const filtered = rows.filter((r) => {
    if (filter === "all") return true;
    return r.status === filter;
  });

  const counts = {
    all: rows.length,
    signed: rows.filter((r) => r.status === "signed").length,
    unsigned: rows.filter((r) => r.status === "unsigned").length,
    outdated: rows.filter((r) => r.status === "outdated").length,
  };

  function handleExport() {
    exportCsv(
      `waivers-${new Date().toISOString().slice(0, 10)}.csv`,
      filtered.map((r) => ({
        ...r,
        full_name: `${r.parent_first_name} ${r.parent_last_name}`.trim(),
        signed_at_fmt: r.signed_at
          ? new Date(r.signed_at).toLocaleString()
          : "",
        status_label: STATUS_LABELS[r.status],
      })),
      [
        { label: "Family Name", key: "full_name" },
        { label: "Email", key: "parent_email" },
        { label: "Status", key: "status_label" },
        { label: "Signed At", key: "signed_at_fmt" },
        { label: "Waiver Version", key: "waiver_version" },
        { label: "App Version", key: "app_version" },
      ],
    );
  }

  return (
    <div className="grid gap-6">
      {/* Contract editor */}
      <ContractEditor
        bodyText={activeWaiverBodyText}
        effectiveDate={activeWaiverEffectiveDate}
      />

      {/* Filter + Export */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="st-chips" role="group" aria-label="Filter by waiver status">
          {(["all", "signed", "unsigned", "outdated"] as Filter[]).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              aria-pressed={filter === f}
              className={`st-chip ${filter === f ? "is-active" : ""}`}
            >
              {f === "all" ? "All" : STATUS_LABELS[f as WaiverRow["status"]]}
              <span className="st-count">{counts[f]}</span>
            </button>
          ))}
        </div>

        <Button type="button" variant="secondary" onClick={handleExport} className="ml-auto" icon={<Download size={15} aria-hidden="true" />}>
          Export CSV
        </Button>
      </div>

      {/* Active version note */}
      {activeVersion !== null && (
        <p className="m-0 text-sm text-fg-2">
          Active waiver:{" "}
          <Badge tone="accent" pill>v{activeVersion}</Badge>
          {counts.outdated > 0 && (
            <span className="ml-2 text-warning">
              — {counts.outdated} famil
              {counts.outdated === 1 ? "y has" : "ies have"} signed an older
              version and will be re-prompted.
            </span>
          )}
        </p>
      )}

      {/* List */}
      {filtered.length === 0 ? (
        <EmptyState icon={<FileSignature size={20} />} title="No families match this filter.">
          Try another status filter.
        </EmptyState>
      ) : (
        <Card padding="none" className="overflow-hidden">
          <ul className="st-list">
            {filtered.map((row) => {
              const name = `${row.parent_first_name} ${row.parent_last_name}`;
              return (
                <li key={row.family_id} className="st-row is-hoverable flex-wrap items-center">
                  <Initials name={name} />
                  <div className="st-row-main min-w-[180px]">
                    <p className="st-row-title">{name}</p>
                    <p className="st-row-meta">{row.parent_email}</p>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-2">
                    <Badge tone={STATUS_TONES[row.status]} pill dot>
                      {STATUS_LABELS[row.status]}
                    </Badge>

                    {row.status === "signed" && (
                      <>
                        {row.signed_at && (
                          <span className="text-xs text-fg-3">
                            {new Date(row.signed_at).toLocaleString()} · v
                            {row.waiver_version}
                            {row.app_version ? ` · app ${row.app_version}` : ""}
                          </span>
                        )}
                        <a
                          href={`/api/admin/waivers/${row.family_id}/pdf`}
                          download
                          className="ui-btn ui-btn--ghost ui-btn--sm"
                        >
                          <Download size={13} aria-hidden="true" />
                          Download PDF
                        </a>
                      </>
                    )}

                    {(row.status === "unsigned" || row.status === "outdated") && (
                      <ReminderButton
                        familyId={row.family_id}
                        email={row.parent_email}
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
