import { Queue, Worker } from "bullmq";
import IORedis from "ioredis";
import PDFDocument from "pdfkit";
import { prisma } from "../lib/prisma.js";
import { encryptRecordPayload } from "../lib/cryptoRecords.js";
import { audit } from "../services/audit.js";
import { uploadBufferToS3 } from "../services/s3upload.js";

const RedisCtor = IORedis as unknown as new (
  url: string,
  options: { maxRetriesPerRequest: null },
) => any;

const connection =
  process.env.REDIS_URL && process.env.REDIS_URL.length > 0
    ? new RedisCtor(process.env.REDIS_URL, { maxRetriesPerRequest: null })
    : null;

export const reminderQueue = connection ? new Queue("appointment-reminders", { connection }) : null;
export const pdfQueue = connection ? new Queue("prescription-pdfs", { connection }) : null;

export async function enqueueAppointmentReminder(appointmentId: string) {
  if (!reminderQueue) return;
  await reminderQueue.add("reminder", { appointmentId }, { delay: 60_000, removeOnComplete: true });
}

export async function enqueuePrescriptionPdf(appointmentId: string) {
  if (!pdfQueue) return;
  await pdfQueue.add("pdf", { appointmentId }, { removeOnComplete: true });
}

export function startWorkers() {
  if (!connection) return;
  new Worker(
    "appointment-reminders",
    async (job) => {
      const { appointmentId } = job.data as { appointmentId: string };
      const appt = await prisma.appointment.findUnique({
        where: { id: appointmentId },
        include: { patient: true, doctor: true, clinic: true },
      });
      if (!appt) return;
      // Demo implementation: record an audit log entry instead of sending email.
      await audit(
        appt.patientId,
        "APPOINTMENT_REMINDER_DUE",
        "Appointment",
        appointmentId,
        { clinic: appt.clinic.name, patientEmail: appt.patient.email },
        undefined,
      );
    },
    { connection },
  );

  new Worker(
    "prescription-pdfs",
    async (job) => {
      const { appointmentId } = job.data as { appointmentId: string };
      const appt = await prisma.appointment.findUnique({
        where: { id: appointmentId },
        include: { patient: true, doctor: true, clinic: true },
      });
      if (!appt) return;
      const chunks: Buffer[] = [];
      const doc = new PDFDocument({ margin: 50 });
      doc.on("data", (c: Buffer) => chunks.push(c));
      await new Promise<void>((resolve, reject) => {
        doc.on("end", resolve);
        doc.on("error", reject);
        doc.fontSize(18).text("Prescription summary", { underline: true });
        doc.moveDown();
        doc.fontSize(11).text(`Clinic: ${appt.clinic.name}`);
        doc.text(`Patient: ${appt.patient.fullName}`);
        doc.text(`Provider: ${appt.doctor.fullName}`);
        doc.text(`Appointment: ${appt.startsAt.toISOString()}`);
        doc.end();
      });
      const pdf = Buffer.concat(chunks);

      // Persist encrypted prescription metadata in PatientRecord.
      const payload = {
        kind: "prescription",
        appointmentId: appt.id,
        clinic: appt.clinic.name,
        patient: appt.patient.fullName,
        doctor: appt.doctor.fullName,
        startsAt: appt.startsAt.toISOString(),
        generatedAt: new Date().toISOString(),
      };
      const enc = encryptRecordPayload(JSON.stringify(payload));

      const contentType = "application/pdf";
      const keyPrefix = `prescriptions/${appt.clinicId}/${appt.patientId}`;
      const uploaded = await uploadBufferToS3(keyPrefix, pdf, contentType);
      const s3Key = uploaded?.key;

      const record = await prisma.patientRecord.create({
        data: {
          clinicId: appt.clinicId,
          patientId: appt.patientId,
          title: `Prescription - ${appt.id}`,
          ciphertext: enc.ciphertext,
          iv: enc.iv,
          authTag: enc.authTag,
          contentType,
          s3Key,
          createdById: appt.doctorId,
        },
      });

      await audit(
        appt.doctorId,
        "PRESCRIPTION_PDF_GENERATED",
        "PatientRecord",
        record.id,
        { appointmentId: appt.id, s3Key: s3Key ?? null },
        undefined,
      );
    },
    { connection },
  );
}
