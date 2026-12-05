"use client";

import { useCallback, useRef, useState } from "react";
import type { BrowserCallCredential } from "../../lib/crm/voice-types";

type TwilioCall = {
  mute: (muted: boolean) => void;
  sendDigits: (digits: string) => void;
  disconnect: () => void;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
};
type TwilioDevice = {
  connect: (options: { params: Record<string, string> }) => Promise<TwilioCall>;
  destroy: () => void;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
};

export type BrowserCallState = { callId: string; status: string; error: string; muted: boolean } | null;

export function useBrowserCall(onFailure: () => void) {
  const deviceRef = useRef<TwilioDevice | null>(null);
  const callRef = useRef<TwilioCall | null>(null);
  const callIdRef = useRef("");
  const [state, setState] = useState<BrowserCallState>(null);

  const preflight = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot request microphone access. Choose My phone instead.");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      throw new Error("Microphone permission was not granted. Allow microphone access before starting a browser call.");
    }
    stream.getTracks().forEach(track => track.stop());
  }, []);

  const connect = useCallback(async (credential: BrowserCallCredential, isStillCurrent: () => boolean = () => true) => {
    if (callIdRef.current && callIdRef.current !== credential.call_id) {
      callRef.current?.disconnect();
      deviceRef.current?.destroy();
      callRef.current = null;
      deviceRef.current = null;
    }
    callIdRef.current = credential.call_id;
    setState({ callId: credential.call_id, status: "Starting browser audio", error: "", muted: false });
    try {
      const { Device } = await import("@twilio/voice-sdk");
      if (!isStillCurrent()) {
        if (callIdRef.current === credential.call_id) { setState(null); callIdRef.current = ""; }
        return;
      }
      const device = new Device(credential.token, { logLevel: 0 }) as unknown as TwilioDevice;
      deviceRef.current = device;
      device.on("error", (error: unknown) => {
        const message = error instanceof Error ? error.message : "Browser audio reported an error.";
        setState(current => current?.callId === credential.call_id ? { ...current, status: "Connection needs attention", error: message } : current);
        onFailure();
      });
      const call = await device.connect({ params: { call_id: credential.call_id, call_permit: credential.permit } });
      if (callIdRef.current !== credential.call_id || !isStillCurrent()) {
        call.disconnect(); device.destroy();
        if (callIdRef.current === credential.call_id) { callIdRef.current = ""; callRef.current = null; deviceRef.current = null; }
        return;
      }
      callRef.current = call;
      setState(current => current?.callId === credential.call_id ? { ...current, status: "Connecting browser audio" } : current);
      call.on("accept", () => setState(current => current?.callId === credential.call_id ? { ...current, status: "Browser audio connected", error: "" } : current));
      call.on("disconnect", () => {
        setState(current => current?.callId === credential.call_id ? { ...current, status: "Browser audio disconnected" } : current);
        if (callIdRef.current === credential.call_id) {
          device.destroy();
          callRef.current = null;
          deviceRef.current = null;
          callIdRef.current = "";
        }
        onFailure();
      });
      call.on("cancel", () => onFailure());
      call.on("error", error => {
        const message = error instanceof Error ? error.message : "Browser audio reported an error.";
        setState(current => current?.callId === credential.call_id ? { ...current, status: "Connection needs attention", error: message } : current);
        onFailure();
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Browser audio could not connect.";
      setState(current => current?.callId === credential.call_id ? { ...current, status: "Connection needs attention", error: message } : current);
      onFailure();
    }
  }, [onFailure]);

  const mute = useCallback((muted: boolean) => {
    if (!callRef.current) return;
    callRef.current.mute(muted);
    setState(current => current ? { ...current, muted } : current);
  }, []);
  const sendDigits = useCallback((digits: string) => callRef.current?.sendDigits(digits), []);
  const disconnect = useCallback((callId: string) => {
    if (callIdRef.current !== callId) return;
    callRef.current?.disconnect();
    deviceRef.current?.destroy();
    callRef.current = null;
    deviceRef.current = null;
    callIdRef.current = "";
  }, []);

  return { state, preflight, connect, mute, sendDigits, disconnect };
}
