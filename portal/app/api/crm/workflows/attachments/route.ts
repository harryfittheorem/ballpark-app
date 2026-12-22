import { ownerRoute } from '@/lib/owner/scope';
import { randomUUID } from "node:crypto";
import { crmContext } from "@/lib/crm/context";
import { applicationOrigin } from "@/lib/crm/connections";
import { assertUUID } from "@/lib/crm/local";
import {
  ALLOWED_SMS_ATTACHMENT_MIME_TYPES,
  MAX_SMS_ATTACHMENT_BYTES,
} from "@/lib/crm/sms-attachments";
import { createServiceClient } from "@/lib/supabase/serviceClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUCKET = "crm-sms-attachments";

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/3gpp": "3gp",
};

function matchesMagicBytes(mime: string, buf: Buffer): boolean {
  if (buf.length < 12) return false;
  if (mime === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mime === "image/gif") {
    return buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38;
  }
  if (mime === "video/mp4" || mime === "video/quicktime" || mime === "video/3gpp") {
    // ISO Base Media File Format header has 'ftyp' at bytes 4..7 (or 'moov'/'mdat'/'wide'/'free' for some MOVs)
    const box = buf.subarray(4, 8).toString("ascii");
    return box === "ftyp" || box === "moov" || box === "mdat" || box === "wide" || box === "free";
  }
  return false;
}

async function onPOST(request: Request) {
  try {
    if (request.headers.get("origin") !== applicationOrigin(request)) {
      return Response.json(
        { error: "Same-origin upload required" },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }

    const ctx = await crmContext(request);
    const query = new URL(request.url).searchParams;
    const locationId = assertUUID(query.get("location_id") || ctx.locations[0]?.id || "");
    if (!ctx.locations.some(l => l.id === locationId)) {
      return Response.json(
        { error: "Location not authorized" },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }

    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return Response.json(
        { error: "Choose a file to upload." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const mime = (file.type || "").toLowerCase();
    if (!(ALLOWED_SMS_ATTACHMENT_MIME_TYPES as readonly string[]).includes(mime)) {
      return Response.json(
        { error: "Unsupported file type. Upload a JPG, PNG, GIF, or short MP4/MOV/3GP video." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    if (file.size <= 0 || file.size > MAX_SMS_ATTACHMENT_BYTES) {
      return Response.json(
        { error: "Attachment must be 5 MB or smaller for MMS delivery." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    if (!matchesMagicBytes(mime, bytes)) {
      return Response.json(
        { error: "File contents do not match the selected image or video format." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const ext = MIME_TO_EXT[mime] || "bin";
    const safeName = (file.name || `attachment.${ext}`)
      .replace(/[^\w.\- ()]/g, "_")
      .slice(0, 120);
    const objectPath = `${ctx.tenantId}/${locationId}/${randomUUID()}.${ext}`;

    const service = createServiceClient();
    let upload = await service.storage.from(BUCKET).upload(objectPath, bytes, {
      contentType: mime,
      upsert: false,
      cacheControl: "31536000",
    });

    if (upload.error && /bucket.*not found/i.test(upload.error.message || "")) {
      await service.storage.createBucket(BUCKET, {
        public: true,
        fileSizeLimit: MAX_SMS_ATTACHMENT_BYTES,
        allowedMimeTypes: [...ALLOWED_SMS_ATTACHMENT_MIME_TYPES],
      });
      upload = await service.storage.from(BUCKET).upload(objectPath, bytes, {
        contentType: mime,
        upsert: false,
        cacheControl: "31536000",
      });
    }

    if (upload.error) {
      return Response.json(
        { error: upload.error.message || "Could not store attachment." },
        { status: 500, headers: { "Cache-Control": "no-store" } },
      );
    }

    const { data: pub } = service.storage.from(BUCKET).getPublicUrl(objectPath);
    return Response.json(
      {
        url: pub.publicUrl,
        name: safeName,
        content_type: mime,
        size: file.size,
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Attachment upload failed";
    return Response.json(
      { error: message.slice(0, 240) },
      { status: /sign-in|authorized|denied/i.test(message) ? 403 : 400, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export const POST = ownerRoute(onPOST, { crm: true });
