import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { AppointmentStatus, Role } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { authMiddleware, requireRoles } from "../middleware/auth.js";
import { audit } from "../services/audit.js";
import { createDailyRoom } from "../services/daily.js";
import { enqueueAppointmentReminder, enqueuePrescriptionPdf } from "../queue/jobs.js";

const router = Router();

function clinicAllowed(user: NonNullable<Express.Request["user"]>, clinicId: string): boolean {
  if (user.role === Role.ADMIN) return true;
  return user.clinicId === clinicId;
}

const bookSchema = z.object({
  clinicId: z.string(),
  doctorId: z.string(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  notes: z.string().optional(),
});

router.post("/", authMiddleware, requireRoles(Role.PATIENT), async (req, res) => {
  const parsed = bookSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const { clinicId, doctorId, notes } = parsed.data;
  const startsAt = new Date(parsed.data.startsAt);
  const endsAt = new Date(parsed.data.endsAt);
  if (req.user!.clinicId !== clinicId) {
    res.status(403).json({ error: "Patient must belong to this clinic" });
    return;
  }
  const doctor = await prisma.user.findFirst({
    where: { id: doctorId, clinicId, role: Role.DOCTOR },
  });
  if (!doctor) {
    res.status(400).json({ error: "Invalid doctor" });
    return;
  }
  const appt = await prisma.appointment.create({
    data: {
      clinicId,
      doctorId,
      patientId: req.user!.id,
      startsAt,
      endsAt,
      status: AppointmentStatus.PENDING,
      notes,
    },
  });
  await audit(req.user!.id, "BOOK_APPOINTMENT", "Appointment", appt.id, { clinicId }, req.ip);
  await enqueueAppointmentReminder(appt.id);
  res.status(201).json(appt);
});

router.get("/mine", authMiddleware, async (req, res) => {
  const u = req.user!;
  let where: Prisma.AppointmentWhereInput;
  if (u.role === Role.ADMIN) where = {};
  else if (u.role === Role.PATIENT) where = { patientId: u.id };
  else if (u.role === Role.DOCTOR) where = { doctorId: u.id };
  else if (u.role === Role.CLINIC_MANAGER && u.clinicId) where = { clinicId: u.clinicId };
  else where = { id: { in: [] } };

  const list = await prisma.appointment.findMany({
    where,
    include: {
      doctor: { select: { id: true, fullName: true, email: true } },
      patient: { select: { id: true, fullName: true, email: true } },
      clinic: { select: { id: true, name: true } },
    },
    orderBy: { startsAt: "asc" },
  });
  res.json(list);
});

const updateSchema = z.object({
  status: z.nativeEnum(AppointmentStatus).optional(),
  createVideoRoom: z.boolean().optional(),
});

router.patch("/:id", authMiddleware, async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const appt = await prisma.appointment.findUnique({ where: { id: String(req.params.id) } });
  if (!appt) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const u = req.user!;
  if (!clinicAllowed(u, appt.clinicId) && u.id !== appt.patientId && u.id !== appt.doctorId) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  let dailyRoomName = appt.dailyRoomName;
  let dailyRoomUrl = appt.dailyRoomUrl;
  if (parsed.data.createVideoRoom && (u.role === Role.DOCTOR || u.role === Role.ADMIN || u.role === Role.CLINIC_MANAGER)) {
    const roomName = `appt-${appt.id}`.replace(/[^a-zA-Z0-9-_]/g, "-").slice(0, 64);
    try {
      const room = await createDailyRoom({ name: roomName });
      if (room) {
        dailyRoomName = room.name;
        dailyRoomUrl = room.url;
      }
    } catch (e) {
      res.status(502).json({ error: (e as Error).message });
      return;
    }
  }
  const updated = await prisma.appointment.update({
    where: { id: appt.id },
    data: {
      status: parsed.data.status ?? undefined,
      dailyRoomName,
      dailyRoomUrl,
    },
    include: {
      doctor: { select: { id: true, fullName: true } },
      patient: { select: { id: true, fullName: true } },
      clinic: true,
    },
  });
  await audit(u.id, "UPDATE_APPOINTMENT", "Appointment", appt.id, { status: updated.status }, req.ip);
  if (parsed.data.status === AppointmentStatus.COMPLETED) {
    await enqueuePrescriptionPdf(appt.id);
  }
  res.json(updated);
});

export default router;

