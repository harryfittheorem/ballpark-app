"use client";

import { useCallback, useEffect, useState } from "react";
import { Bot, Plus, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input, TextArea } from "@/components/ui/Input";
import { Loader } from "@/components/ui/Loader";
import { Modal } from "@/components/ui/Modal";
import { Table, Td, Th, Tr } from "@/components/ui/Table";
import { ApiError, api, botsPath, errorText, formatWhen, STATUS_LABEL, STATUS_TONE, type BotSummary } from "./api";
import { AiBotEditor } from "./AiBotEditor";
import "./ai-bots.css";

/**
 * Settings > Automations > AI Bots. Lists the location's bots and opens the
 * editor. Owners and location admins create and change bots; other staff can
 * look and use Test. Nothing here sends texts to families yet.
 */

interface Props { locationId: string; preview: boolean }

function readBotParam(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("bot");
}

function writeBotParam(botId: string | null) {
  const url = new URL(window.location.href);
  if (botId) url.searchParams.set("bot", botId);
  else url.searchParams.delete("bot");
  window.history.replaceState(window.history.state, "", url.toString());
}

export default function CRMAiBots({ locationId, preview }: Props) {
  const [bots, setBots] = useState<BotSummary[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [loadError, setLoadError] = useState<{ status: number; message: string } | null>(null);
  const [openBot, setOpenBot] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await api<{ can_edit: boolean; bots: BotSummary[] }>(`${botsPath()}?location_id=${encodeURIComponent(locationId)}`);
      setBots(data.bots);
      setCanEdit(data.can_edit);
    } catch (e) {
      setLoadError({ status: e instanceof ApiError ? e.status : 0, message: errorText(e, "AI Bots could not be loaded.") });
    }
  }, [locationId]);

  useEffect(() => {
    if (preview) return;
    setOpenBot(readBotParam());
    void load();
  }, [load, preview]);

  const open = (botId: string | null) => {
    setOpenBot(botId);
    writeBotParam(botId);
    if (!botId) void load();
  };

  async function create() {
    setCreating(true);
    setCreateError("");
    try {
      const result = await api<{ bot_id: string }>(botsPath(), {
        method: "POST",
        body: { location_id: locationId, name: name.trim(), ...(description.trim() ? { description: description.trim() } : {}) },
      });
      setCreateOpen(false);
      setName("");
      setDescription("");
      open(result.bot_id);
    } catch (e) {
      setCreateError(errorText(e, "The bot could not be created."));
    } finally {
      setCreating(false);
    }
  }

  if (preview) {
    return (
      <section className="aib-root">
        <EmptyState icon={<Bot size={22} />} title="AI Bots is not available in isolated staging">Switch off staging to manage AI Bots.</EmptyState>
      </section>
    );
  }

  if (openBot) {
    return <section className="aib-root"><AiBotEditor key={openBot} botId={openBot} onBack={() => open(null)} /></section>;
  }

  return (
    <section className="aib-root" aria-labelledby="aib-title">
      <div className="aib-head">
        <div>
          <h2 id="aib-title">AI Bots</h2>
          <p>Bots that answer parents&apos; text messages for this location: answering questions, booking sessions, and handing over to a person when needed.</p>
        </div>
        <div className="aib-inline">
          <Button variant="ghost" size="sm" type="button" icon={<RefreshCw size={14} aria-hidden="true" />} onClick={() => void load()}>Refresh</Button>
          {canEdit ? <Button type="button" icon={<Plus size={14} aria-hidden="true" />} onClick={() => setCreateOpen(true)}>New bot</Button> : null}
        </div>
      </div>
      <p className="aib-notice">Bots are not connected to real text messages yet. You can build them, try them in a private test chat, and publish versions. Connecting a bot to families comes in a later step, after approval.</p>
      {!canEdit && bots ? <p className="aib-muted">Owners and location admins can create and change bots. You can open them and use the test chat.</p> : null}

      {loadError ? (
        loadError.status === 404 && !bots ? (
          <EmptyState icon={<Bot size={22} />} title="AI Bots is not switched on">{loadError.message} Ask the account owner if you expected to see it.</EmptyState>
        ) : (
          <div className="aib-warning" role="alert">
            {loadError.message} <Button variant="ghost" size="sm" type="button" onClick={() => void load()}>Try again</Button>
          </div>
        )
      ) : null}

      {!bots && !loadError ? <Loader label="Loading AI Bots" /> : null}

      {bots && bots.length === 0 ? (
        <EmptyState icon={<Bot size={22} />} title="No bots yet"
          action={canEdit ? <Button type="button" icon={<Plus size={14} aria-hidden="true" />} onClick={() => setCreateOpen(true)}>Create your first bot</Button> : undefined}>
          {canEdit ? "Create a bot, test it in the private chat, then publish it." : "No one has created a bot for this location yet."}
        </EmptyState>
      ) : null}

      {bots && bots.length > 0 ? (
        <Table caption="AI Bots at this location">
          <thead>
            <tr><Th>Bot</Th><Th>Status</Th><Th>Live version</Th><Th>Draft</Th><Th>Last changed</Th></tr>
          </thead>
          <tbody>
            {bots.map((bot) => (
              <Tr key={bot.id}>
                <Td>
                  <button type="button" className="aib-row-button" onClick={() => open(bot.id)}>{bot.name}</button>
                  {bot.description ? <span className="aib-row-sub">{bot.description}</span> : null}
                </Td>
                <Td><Badge tone={STATUS_TONE[bot.status]}>{STATUS_LABEL[bot.status]}</Badge></Td>
                <Td>{bot.live_version ? `Version ${bot.live_version}` : <span className="aib-muted">Not published</span>}</Td>
                <Td>{bot.draft_version ? `Version ${bot.draft_version}` : <span className="aib-muted">None</span>}</Td>
                <Td>{formatWhen(bot.updated_at)}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      ) : null}

      <Modal open={createOpen} onClose={() => !creating && setCreateOpen(false)} dismissible={!creating} title="New bot"
        description="The bot starts as a draft with safe default settings. Nothing is sent to families."
        footer={<>
          <Button variant="ghost" type="button" onClick={() => setCreateOpen(false)} disabled={creating}>Cancel</Button>
          <Button type="button" loading={creating} disabled={!name.trim()} onClick={() => void create()}>Create bot</Button>
        </>}>
        <div className="aib-fields">
          <Input label="Name" helper="Staff see this name. For example “Front desk helper”." value={name} maxLength={80}
            onChange={(event) => setName(event.target.value)} autoFocus />
          <TextArea label="What is it for?" optional helper="A short note for your team." value={description} maxLength={500} rows={3}
            onChange={(event) => setDescription(event.target.value)} />
          {createError ? <p className="ui-error" role="alert">{createError}</p> : null}
        </div>
      </Modal>
    </section>
  );
}
