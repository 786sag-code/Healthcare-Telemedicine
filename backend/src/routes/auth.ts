import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { Role } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { authMiddleware, signToken } from "../middleware/auth.js";
import { audit } from "../services/audit.js";

const router = Router();

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  fullName: z.string().min(1),
  role: z.nativeEnum(Role).optional(),
  clinicId: z.string().optional(),
});

router.post("/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const { email, password, fullName, clinicId } = parsed.data;
  let role = parsed.data.role ?? Role.PATIENT;
  if (role === Role.ADMIN || role === Role.CLINIC_MANAGER) {
    res.status(403).json({ error: "Cannot self-register as admin or clinic manager" });
    return;
  }
  if (role === Role.DOCTOR || role === Role.PATIENT) {
    if (!clinicId) {
      res.status(400).json({ error: "clinicId required for doctor/patient registration" });
      return;
    }
    const clinic = await prisma.clinic.findUnique({ where: { id: clinicId } });
    if (!clinic) {
      res.status(400).json({ error: "Invalid clinic" });
      return;
    }
  }
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    res.status(409).json({ error: "Email already registered" });
    return;
  }
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash,
      fullName,
      role,
      clinicId: role === Role.PATIENT || role === Role.DOCTOR ? clinicId! : null,
    },
  });
  await audit(user.id, "REGISTER", "User", user.id, { role }, req.ip);
  const token = signToken({ sub: user.id, role: user.role, clinicId: user.clinicId });
  res.status(201).json({
    token,
    user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role, clinicId: user.clinicId },
  });
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

router.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const { email, password } = parsed.data;
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }
  await audit(user.id, "LOGIN", "User", user.id, undefined, req.ip);
  const token = signToken({ sub: user.id, role: user.role, clinicId: user.clinicId });
  res.json({
    token,
    user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role, clinicId: user.clinicId },
  });
});

router.get("/me", authMiddleware, async (req, res) => {
  const u = await prisma.user.findUnique({
    where: { id: req.user!.id },
    include: { clinic: true },
  });
  if (!u) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  res.json({
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    role: u.role,
    clinicId: u.clinicId,
    clinic: u.clinic,
  });
});

export default router;
