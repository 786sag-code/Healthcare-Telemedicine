import { PrismaClient, Role } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const clinic = await prisma.clinic.upsert({
    where: { id: "seed-clinic-1" },
    update: {},
    create: { id: "seed-clinic-1", name: "Demo Community Clinic" },
  });

  const hash = await bcrypt.hash("Demo12345!", 12);

  const admin = await prisma.user.upsert({
    where: { email: "admin@demo.health" },
    update: {},
    create: {
      email: "admin@demo.health",
      passwordHash: hash,
      fullName: "System Admin",
      role: Role.ADMIN,
    },
  });

  const manager = await prisma.user.upsert({
    where: { email: "manager@demo.health" },
    update: {},
    create: {
      email: "manager@demo.health",
      passwordHash: hash,
      fullName: "Clinic Manager",
      role: Role.CLINIC_MANAGER,
      clinicId: clinic.id,
    },
  });

  const doctor = await prisma.user.upsert({
    where: { email: "doctor@demo.health" },
    update: {},
    create: {
      email: "doctor@demo.health",
      passwordHash: hash,
      fullName: "Dr. Jane Smith",
      role: Role.DOCTOR,
      clinicId: clinic.id,
    },
  });

  const patient = await prisma.user.upsert({
    where: { email: "patient@demo.health" },
    update: {},
    create: {
      email: "patient@demo.health",
      passwordHash: hash,
      fullName: "Alex Patient",
      role: Role.PATIENT,
      clinicId: clinic.id,
    },
  });

  await prisma.doctorAvailability.deleteMany({
    where: { doctorId: doctor.id, clinicId: clinic.id, weekday: 1 },
  });
  await prisma.doctorAvailability.create({
    data: {
      clinicId: clinic.id,
      doctorId: doctor.id,
      weekday: 1,
      startMin: 9 * 60,
      endMin: 17 * 60,
    },
  });

  console.info("Seed OK:", { clinic: clinic.name, admin: admin.email, doctor: doctor.email, patient: patient.email });
}

main()
  .then(() => prisma.$disconnect())
  .catch((e) => {
    console.error(e);
    prisma.$disconnect();
    process.exit(1);
  });
