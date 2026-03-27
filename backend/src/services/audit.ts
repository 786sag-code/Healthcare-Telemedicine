import { prisma } from "../lib/prisma.js";

export async function audit(
  userId: string | undefined,
  action: string,
  entity: string,
  entityId: string | undefined,
  meta: Record<string, unknown> | undefined,
  ip: string | undefined,
) {
  await prisma.auditLog.create({
    data: {
      userId,
      action,
      entity,
      entityId,
      meta: meta ? JSON.stringify(meta) : undefined,
      ip,
    },
  });
}
