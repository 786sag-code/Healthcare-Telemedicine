import { Router } from "express";
import { z } from "zod";
import { Role } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { authMiddleware, requireRoles } from "../middleware/auth.js";
import { audit } from "../services/audit.js";

const router = Router();

function assertClinicAccess(user: Express.Request["user"], clinicId: string): boolean {
  if (!user) return false;
  if (user.role === Role.ADMIN) return true;
  return user.clinicId === clinicId;
}

router.get("/:clinicId", authMiddleware, async (req, res) => {
  const clinicId = String(req.params.clinicId);
  if (!assertClinicAccess(req.user, clinicId)) {
    res.status(403).json({ error: "Clinic access denied" });
    return;
  }
  const where =
    req.user!.role === Role.ADMIN
      ? { clinicId }
      : req.user!.role === Role.DOCTOR
        ? { clinicId, doctorId: req.user!.id }
        : { clinicId };

  const rows = await prisma.doctorAvailability.findMany({
    where,
    include: { doctor: { select: { id: true, fullName: true, email: true } } },
    orderBy: [{ weekday: "asc" }, { startMin: "asc" }],
  });
  res.json(rows);
});

const upsertSchema = z.object({
  weekday: z.number().int().min(0).max(6),
  startMin: z.number().int().min(0).max(1439),
  endMin: z.number().int().min(0).max(1439),
});

router.post("/:clinicId", authMiddleware, requireRoles(Role.DOCTOR, Role.ADMIN, Role.CLINIC_MANAGER), async (req, res) => {
  const clinicId = String(req.params.clinicId);
  if (!assertClinicAccess(req.user, clinicId)) {
    res.status(403).json({ error: "Clinic access denied" });
    return;
  }
  const parsed = upsertSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const doctorId = req.user!.role === Role.DOCTOR ? req.user!.id : (req.body.doctorId as string | undefined);
  if (!doctorId) {
    res.status(400).json({ error: "doctorId required for admin/clinic manager" });
    return;
  }
  const doctor = await prisma.user.findFirst({
    where: { id: doctorId, clinicId, role: Role.DOCTOR },
  });
  if (!doctor) {
    res.status(400).json({ error: "Invalid doctor for this clinic" });
    return;
  }
  if (parsed.data.endMin <= parsed.data.startMin) {
    res.status(400).json({ error: "endMin must be after startMin" });
    return;
  }
  const row = await prisma.doctorAvailability.create({
    data: {
      clinicId,
      doctorId,
      weekday: parsed.data.weekday,
      startMin: parsed.data.startMin,
      endMin: parsed.data.endMin,
    },
  });
  await audit(req.user!.id, "CREATE_AVAILABILITY", "DoctorAvailability", row.id, { clinicId }, req.ip);
  res.status(201).json(row);
});

router.delete("/:clinicId/:id", authMiddleware, requireRoles(Role.DOCTOR, Role.ADMIN, Role.CLINIC_MANAGER), async (req, res) => {
  const clinicId = String(req.params.clinicId); const id = String(req.params.id);
  if (!assertClinicAccess(req.user, clinicId)) {
    res.status(403).json({ error: "Clinic access denied" });
    return;
  }
  const existing = await prisma.doctorAvailability.findFirst({
    where: { id, clinicId },
  });
  if (!existing) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (req.user!.role === Role.DOCTOR && existing.doctorId !== req.user!.id) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  await prisma.doctorAvailability.delete({ where: { id } });
  await audit(req.user!.id, "DELETE_AVAILABILITY", "DoctorAvailability", id, { clinicId }, req.ip);
  res.status(204).send();
});

export default router;
