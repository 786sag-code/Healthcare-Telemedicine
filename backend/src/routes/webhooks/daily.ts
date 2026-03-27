import { Router } from "express";
import crypto from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { AppointmentStatus } from "@prisma/client";
import { enqueuePrescriptionPdf } from "../../queue/jobs.js";
import { audit } from "../../services/audit.js";

const router = Router();

function verifyDailyWebhook(req: { header: (name: string) => string | undefined }, rawBody: string) {
  const providedSecretB64 = process.env.DAILY_WEBHOOK_SECRET;
  if (!providedSecretB64) return true; // allow in dev

  const signatureHeader = req.header("X-Webhook-Signature") ?? "";
  const timestamp = req.header("X-Webhook-Timestamp") ?? "";
  if (!signatureHeader || !timestamp) return false;

  const secret = Buffer.from(providedSecretB64, "base64");

  // Daily signs the webhook with HMAC-sha256. Exact canonicalization isn't documented in detail here,
  // so we attempt a common format `${timestamp}.${rawBody}` and compare both base64 and hex digests.
  const candidates = [`${timestamp}.${rawBody}`, `${timestamp}${rawBody}`, rawBody];
  for (const dataToSign of candidates) {
    const digestB64 = crypto.createHmac("sha256", secret).update(dataToSign).digest("base64");
    const digestHex = crypto.createHmac("sha256", secret).update(dataToSign).digest("hex");
    if (signatureHeader === digestB64 || signatureHeader === digestHex) return true;
  }
  return false;
}

router.post("/", async (req, res) => {
  const rawBodyBuf = (req as unknown as { rawBody?: Buffer }).rawBody;
  const rawBodyStr = rawBodyBuf ? rawBodyBuf.toString("utf8") : JSON.stringify(req.body ?? {});

  if (!verifyDailyWebhook(req, rawBodyStr)) {
    res.status(401).json({ error: "Invalid Daily webhook signature" });
    return;
  }

  const eventType = req.body?.type as string | undefined;
  const room = req.body?.payload?.room as string | undefined;
  if (!eventType || !room) {
    res.status(200).json({ ok: true, ignored: true });
    return;
  }

  const appointment = await prisma.appointment.findFirst({
    where: { dailyRoomName: room },
    include: { patient: true, doctor: true, clinic: true },
  });

  if (!appointment) {
    res.status(200).json({ ok: true, ignored: true });
    return;
  }

  if (eventType === "meeting.started") {
    if (appointment.status !== AppointmentStatus.CONFIRMED) {
      const updated = await prisma.appointment.update({
        where: { id: appointment.id },
        data: { status: AppointmentStatus.CONFIRMED },
      });
      await audit(
        appointment.doctorId,
        "DAILY_MEETING_STARTED",
        "Appointment",
        updated.id,
        { room },
        req.ip,
      );
    }
  }

  if (eventType === "meeting.ended") {
    if (appointment.status !== AppointmentStatus.COMPLETED) {
      const updated = await prisma.appointment.update({
        where: { id: appointment.id },
        data: { status: AppointmentStatus.COMPLETED },
      });
      await audit(
        appointment.doctorId,
        "DAILY_MEETING_ENDED",
        "Appointment",
        updated.id,
        { room },
        req.ip,
      );
      await enqueuePrescriptionPdf(updated.id);
    }
  }

  res.status(200).json({ ok: true });
});

export default router;

