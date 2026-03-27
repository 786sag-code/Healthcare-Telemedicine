import { Router } from "express";
import { z } from "zod";
import { Role } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { authMiddleware, requireRoles } from "../middleware/auth.js";
import { audit } from "../services/audit.js";

const router = Router();

router.get("/", authMiddleware, async (req, res) => {
  if (req.user!.role === Role.ADMIN) {
    const list = await prisma.clinic.findMany({ orderBy: { name: "asc" } });
    res.json(list);
    return;
  }
  if (req.user!.clinicId) {
    const c = await prisma.clinic.findUnique({ where: { id: req.user!.clinicId } });
    res.json(c ? [c] : []);
    return;
  }
  const list = await prisma.clinic.findMany({ orderBy: { name: "asc" } });
  res.json(list);
});

const createSchema = z.object({ name: z.string().min(1) });

router.post("/", authMiddleware, requireRoles(Role.ADMIN), async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const clinic = await prisma.clinic.create({ data: { name: parsed.data.name } });
  await audit(req.user!.id, "CREATE_CLINIC", "Clinic", clinic.id, { name: clinic.name }, req.ip);
  res.status(201).json(clinic);
});

export default router;
