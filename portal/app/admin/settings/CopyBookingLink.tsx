"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

export function CopyBookingLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Fallback for browsers that block clipboard in non-HTTPS
      const el = document.createElement("textarea");
      el.value = url;
      el.style.position = "fixed";
      el.style.opacity = "0";
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  }

  return (
    <div className="grid gap-3">
      <div className="st-link-box">
        <code>{url}</code>
        <button
          type="button"
          onClick={handleCopy}
          className={`ui-btn ui-btn--sm ${copied ? "ui-btn--secondary" : "ui-btn--primary"}`}
          aria-live="polite"
        >
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied ? "Copied!" : "Copy Link"}
        </button>
      </div>
      <p className="m-0 text-xs text-fg-3">
        Share this URL on your website, social media, or Google Business profile
        so prospective members can browse sessions and book without logging in.
      </p>
    </div>
  );
}
