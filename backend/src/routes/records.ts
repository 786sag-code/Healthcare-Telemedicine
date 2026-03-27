import { Router } from "express";
import multer from "multer";
import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { Role } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import { encryptRecordPayload, decryptRecordPayload } from "../lib/cryptoRecords.js";
import { audit } from "../services/audit.js";
import { uploadBufferToS3 } from "../services/s3upload.js";
const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB
});

function canAccessRecord(
  user: NonNullable<Express.Request["user"]>,
  clinicId: string,
  patientId: string,
): boolean {
  if (user.role === Role.ADMIN) return true;
  if (user.clinicId !== clinicId) return false;
  if (user.role === Role.PATIENT) return user.id === patientId;
  return user.role === Role.DOCTOR || user.role === Role.CLINIC_MANAGER;
}

router.get("/:clinicId/patient/:patientId", authMiddleware, async (req, res) => {
  const clinicId = String(req.params.clinicId); const patientId = String(req.params.patientId);
  if (!canAccessRecord(req.user!, clinicId, patientId)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const rows = await prisma.patientRecord.findMany({
    where: { clinicId, patientId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      createdAt: true,
      updatedAt: true,
      s3Key: true,
    },
  });
  res.json(rows);
});

router.get("/:clinicId/patient/:patientId/:recordId", authMiddleware, async (req, res) => {
  const clinicId = String(req.params.clinicId); const patientId = String(req.params.patientId); const recordId = String(req.params.recordId);
  if (!canAccessRecord(req.user!, clinicId, patientId)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const row = await prisma.patientRecord.findFirst({
    where: { id: recordId, clinicId, patientId },
  });
  if (!row) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  let payload: unknown;
  try {
    const json = decryptRecordPayload(row.ciphertext, row.iv, row.authTag);
    payload = JSON.parse(json);
  } catch {
    res.status(500).json({ error: "Decryption failed" });
    return;
  }
  res.json({
    id: row.id,
    title: row.title,
    contentType: row.contentType,
    payload,
    s3Key: row.s3Key,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
});

const createSchema = z.object({
  title: z.string().min(1),
  payload: z.unknown(),
});

router.post("/:clinicId/patient/:patientId", authMiddleware, async (req, res) => {
  const clinicId = String(req.params.clinicId); const patientId = String(req.params.patientId);
  const u = req.user!;
  if (u.clinicId !== clinicId || u.role === Role.PATIENT) {
    res.status(403).json({ error: "Only clinic staff can create records" });
    return;
  }
  if (![Role.DOCTOR, Role.CLINIC_MANAGER, Role.ADMIN].includes(u.role)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const plain = JSON.stringify(parsed.data.payload);
  const enc = encryptRecordPayload(plain);
  const rec = await prisma.patientRecord.create({
    data: {
      clinicId,
      patientId,
      title: parsed.data.title,
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      authTag: enc.authTag,
      createdById: u.id,
    },
  });
  await audit(u.id, "CREATE_RECORD", "PatientRecord", rec.id, { clinicId, patientId }, req.ip);
  res.status(201).json({ id: rec.id, title: rec.title, createdAt: rec.createdAt });
});

router.post(
  "/:clinicId/patient/:patientId/upload",
  authMiddleware,
  upload.single("file"),
  async (req, res) => {
    const clinicId = String(req.params.clinicId);
    const patientId = String(req.params.patientId);
    const u = req.user!;

    if (u.clinicId !== clinicId || u.role === Role.PATIENT) {
      res.status(403).json({ error: "Only clinic staff can upload files" });
      return;
    }
    if (![Role.DOCTOR, Role.CLINIC_MANAGER, Role.ADMIN].includes(u.role)) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: "Missing multipart file field: `file`" });
      return;
    }

    const title = typeof req.body.title === "string" ? req.body.title : req.file.originalname;
    const payloadText = typeof req.body.payload === "string" ? req.body.payload : undefined;
    let extraPayload: unknown = undefined;
    if (payloadText) {
      try {
        extraPayload = JSON.parse(payloadText);
      } catch {
        res.status(400).json({ error: "Invalid `payload` JSON" });
        return;
      }
    }

    const fileMeta: Record<string, unknown> = {
      originalName: req.file.originalname,
      size: req.file.size,
      contentType: req.file.mimetype,
      extra: extraPayload ?? null,
      uploadedAt: new Date().toISOString(),
    };

    const enc = encryptRecordPayload(JSON.stringify(fileMeta));

    let s3Key: string | undefined;
    const contentType = req.file.mimetype || "application/octet-stream";
    const keyPrefix = `patient-files/${clinicId}/${patientId}`;

    const uploaded = await uploadBufferToS3(keyPrefix, req.file.buffer, contentType);
    if (uploaded) {
      s3Key = uploaded.key;
    } else {
      // Local fallback when S3 isn't configured (so dev can still run end-to-end).
      const root = path.join(process.cwd(), "uploads");
      const dir = path.join(root, clinicId, patientId);
      await fs.mkdir(dir, { recursive: true });
      const localName = `${randomBytes(16).toString("hex")}-${req.file.originalname}`;
      const localPath = path.join(dir, localName);
      await fs.writeFile(localPath, req.file.buffer);
      s3Key = localPath;
    }

    const rec = await prisma.patientRecord.create({
      data: {
        clinicId,
        patientId,
        title,
        ciphertext: enc.ciphertext,
        iv: enc.iv,
        authTag: enc.authTag,
        contentType,
        s3Key,
        createdById: u.id,
      },
    });

    await audit(
      u.id,
      "UPLOAD_RECORD",
      "PatientRecord",
      rec.id,
      { clinicId, patientId, file: { originalName: req.file.originalname, size: req.file.size, contentType } },
      req.ip,
    );

    res.status(201).json({ id: rec.id, title: rec.title, s3Key: rec.s3Key, createdAt: rec.createdAt });
  },
);

export default router;
