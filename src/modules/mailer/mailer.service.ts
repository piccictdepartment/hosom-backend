import { prisma } from "../../config/database.js";
import type { Role } from "../../generated/prisma/client.js";

export async function listMailerContacts(search?: string) {
  const term = search?.trim();
  return prisma.mailerContact.findMany({
    where: term
      ? {
          OR: [
            { name: { contains: term } },
            { email: { contains: term } },
            { contactName: { contains: term } },
          ],
        }
      : undefined,
    include: {
      createdBy: { select: { id: true, firstName: true, surname: true, role: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function createMailerContact(
  input: {
    name: string;
    email: string;
    contactName?: string;
    phone?: string;
    address?: string;
  },
  createdById: string,
) {
  return prisma.mailerContact.create({
    data: {
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      contactName: input.contactName?.trim() || null,
      phone: input.phone?.trim() || null,
      address: input.address?.trim() || null,
      createdById,
    },
    include: {
      createdBy: { select: { id: true, firstName: true, surname: true, role: true } },
    },
  });
}

export async function deleteMailerContact(id: string) {
  return prisma.mailerContact.delete({ where: { id } });
}

export async function listMailerMessages(search?: string) {
  const term = search?.trim();
  return prisma.mailerMessage.findMany({
    where: term
      ? {
          OR: [
            { subject: { contains: term } },
            { body: { contains: term } },
            { recipientEmails: { contains: term } },
            { recipientNames: { contains: term } },
          ],
        }
      : undefined,
    include: {
      sender: { select: { id: true, firstName: true, surname: true, role: true } },
    },
    orderBy: { sentAt: "desc" },
  });
}

export async function sendMailerMessage(
  input: {
    subject: string;
    body: string;
    recipientEmails: string[];
    recipientNames: string[];
    attachmentName?: string;
  },
  senderId: string,
  senderRole: Role,
) {
  return prisma.mailerMessage.create({
    data: {
      subject: input.subject.trim(),
      body: input.body.trim(),
      recipientEmails: input.recipientEmails.join(", "),
      recipientNames: input.recipientNames.join(", "),
      attachmentName: input.attachmentName?.trim() || null,
      senderId,
      senderRole,
    },
    include: {
      sender: { select: { id: true, firstName: true, surname: true, role: true } },
    },
  });
}
