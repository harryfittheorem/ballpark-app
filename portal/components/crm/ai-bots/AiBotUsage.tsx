"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Loader } from "@/components/ui/Loader";
import { StatTile } from "@/components/ui/StatTile";
import { Table, Td, Th, Tr } from "@/components/ui/Table";
import { api, botsPath, errorText, usd } from "./api";
import { AiBotSpendLimits } from "./AiBotSpendLimits";

/** AI cost and tokens for one bot, from the cost ledger. Text-message costs are separate. */

interface Totals { key: string; calls: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; cost_usd: number }
interface Usage extends Record<string, unknown> {
  days: number;
  truncated: boolean;
  total: Omit<Totals, "key"> & { avg_latency_ms: number };
  by_day: Totals[];
  by_model: Totals[];
  by_purpose: Totals[];
  by_route?: Totals[];
}

const RANGES = [7, 30, 90] as const;

function Breakdown({ title, rows, keyLabel }: { title: string; rows: Totals[]; keyLabel: string }) {
  if (!rows.length) return null;
  return (
    <Table caption={title}>
      <thead><tr><Th>{keyLabel}</Th><Th align="right">AI calls</Th><Th align="right">Tokens in</Th><Th align="right">Tokens out</Th><Th align="right">Cost</Th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <Tr key={r.key}>
            <Td>{r.key}</Td>
            <Td align="right">{r.calls.toLocaleString()}</Td>
            <Td align="right">{r.input_tokens.toLocaleString()}</Td>
            <Td align="right">{r.output_tokens.toLocaleString()}</Td>
            <Td align="right">{usd(r.cost_usd)}</Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

export function AiBotUsage({ botId }: { botId: string }) {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const [data, setData] = useState<Usage | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      setData(await api<Usage>(`${botsPath(botId, "/usage")}?days=${days}`));
    } catch (e) {
      setError(errorText(e, "Usage could not be loaded."));
    }
  }, [botId, days]);

  useEffect(() => { setData(null); void load(); }, [load]);

  return (
    <div className="aib-stack">
      <AiBotSpendLimits botId={botId} />
      <div className="aib-toolbar">
        <div className="aib-inline" role="group" aria-label="Time range">
          {RANGES.map((n) => (
            <Button key={n} size="sm" variant={n === days ? "primary" : "ghost"} type="button" aria-pressed={n === days} onClick={() => setDays(n)}>Last {n} days</Button>
          ))}
        </div>
        <span className="aib-muted">AI costs only. Text-message (SMS) costs are not included here.</span>
      </div>
      {error ? <p className="aib-warning" role="alert">{error} <Button variant="ghost" size="sm" type="button" onClick={() => void load()}>Try again</Button></p> : null}
      {!data && !error ? <Loader label="Loading usage" /> : null}
      {data ? (
        <>
          <div className="aib-grid">
            <StatTile label="AI cost" value={usd(data.total.cost_usd)} footnote={`last ${data.days} days`} accent />
            <StatTile label="AI calls" value={data.total.calls.toLocaleString()} />
            <StatTile label="Tokens in / out" value={`${data.total.input_tokens.toLocaleString()} / ${data.total.output_tokens.toLocaleString()}`} />
            <StatTile label="Average reply time" value={`${(data.total.avg_latency_ms / 1000).toFixed(1)}s`} footnote="per AI call" />
          </div>
          {data.truncated ? <p className="aib-warning">Only the latest 5,000 AI calls are counted here. Pick a shorter range for exact totals.</p> : null}
          {data.total.calls === 0 ? <p className="aib-muted">No AI calls in this period. Test chats and checks show up here once they run.</p> : null}
          <Breakdown title="By purpose" keyLabel="Purpose" rows={data.by_purpose} />
          <Breakdown title="By model" keyLabel="Model" rows={data.by_model} />
          <Breakdown title="By model choice (smart switching)" keyLabel="Why this model" rows={data.by_route ?? []} />
          <Breakdown title="By day (UTC)" keyLabel="Day" rows={data.by_day} />
        </>
      ) : null}
    </div>
  );
}
