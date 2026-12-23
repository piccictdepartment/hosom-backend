import type { Server as HttpServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { prisma } from "../../config/database.js";
import { verifyToken } from "../../core/security/jwt.js";
import { assertCourseTeachingAccess } from "../../utils/courseAccess.js";
import { normaliseIp, readLock } from "./sittingLock.js";

type Client = {
  socket: WebSocket;
  userId: string;
  role: string;
  sessionId?: string;
  attemptId?: string;
  assessmentId?: string;
  watching?: string;
};

const clients = new Set<Client>();

function send(socket: WebSocket, payload: unknown) {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(payload));
}

function peers(filter: (client: Client) => boolean) {
  return [...clients].filter(filter);
}

async function authenticate(token: string) {
  const payload = await verifyToken(token);
  const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true, role: true, isActive: true } });
  if (!user?.isActive) throw new Error("inactive");
  if (payload.jti) {
    const session = await prisma.userSession.findUnique({ where: { id: payload.jti }, select: { userId: true, revokedAt: true, expiresAt: true } });
    if (!session || session.userId !== user.id || session.revokedAt || session.expiresAt <= new Date()) throw new Error("session");
  }
  return { userId: user.id, role: user.role, sessionId: payload.jti };
}

export function attachProctoringSocket(server: HttpServer) {
  const wss = new WebSocketServer({ server, path: "/api/proctoring/ws" });
  wss.on("connection", (socket, req) => {
    const url = new URL(req.url ?? "", "http://localhost");
    const token = url.searchParams.get("token") ?? "";
    const ip = normaliseIp(req.socket.remoteAddress ?? null);
    const pending: WebSocket.RawData[] = [];
    let client: Client | null = null;
    const onMessage = (raw: WebSocket.RawData) => {
      if (!client) {
        pending.push(raw);
        return;
      }
      void handleMessage(client, String(raw), ip).catch((error) => send(socket, { type: "error", message: error instanceof Error ? error.message : "Signal failed" }));
    };
    socket.on("message", onMessage);
    void authenticate(token)
      .then((auth) => {
        client = { socket, ...auth };
        clients.add(client);
        send(socket, { type: "ready" });
        pending.splice(0).forEach((raw) => onMessage(raw));
        socket.on("close", () => {
          if (!client) return;
          clients.delete(client);
          if (client.attemptId) {
            for (const lecturer of peers((row) => row.role !== "STUDENT" && row.assessmentId === client!.assessmentId)) {
              send(lecturer.socket, { type: "publisher-left", attemptId: client!.attemptId });
            }
          }
        });
      })
      .catch(() => socket.close(4401, "Unauthorized"));
  });
}

async function handleMessage(client: Client, raw: string, ip: string | null) {
  const message = JSON.parse(raw) as { type: string; attemptId?: string; assessmentId?: string; sdp?: unknown; candidate?: unknown; to?: string };
  if (message.type === "publish") {
    if (client.role !== "STUDENT" || !message.attemptId) throw new Error("Students publish their own sitting");
    const student = await prisma.student.findUnique({ where: { userId: client.userId }, select: { id: true } });
    const attempt = await prisma.assessmentAttempt.findUnique({
      where: { id: message.attemptId },
      select: { id: true, studentId: true, status: true, assessmentId: true, sessionId: true, ipAddress: true },
    });
    if (!student || !attempt || attempt.studentId !== student.id || attempt.status !== "IN_PROGRESS") throw new Error("Sitting not found");
    const lock = readLock(attempt.id);
    const sessionId = lock?.sessionId ?? attempt.sessionId;
    const boundIp = lock?.ip ?? attempt.ipAddress;
    if (sessionId && sessionId !== (client.sessionId ?? null)) throw new Error("Sitting locked");
    if (boundIp && boundIp !== ip) throw new Error("Sitting locked");
    client.attemptId = attempt.id;
    client.assessmentId = attempt.assessmentId;
    send(client.socket, { type: "published", attemptId: attempt.id });
    for (const lecturer of peers((row) => row.role !== "STUDENT" && row.assessmentId === attempt.assessmentId)) {
      send(lecturer.socket, { type: "publisher-joined", attemptId: attempt.id });
      send(client.socket, { type: "watcher-joined", watcherId: lecturer.userId, attemptId: attempt.id });
    }
    return;
  }
  if (message.type === "watch") {
    if (client.role === "STUDENT" || !message.assessmentId) throw new Error("Staff watch sittings");
    const paper = await prisma.assessment.findUnique({ where: { id: message.assessmentId }, select: { courseId: true } });
    if (!paper) throw new Error("Paper not found");
    await assertCourseTeachingAccess(client.userId, client.role as never, paper.courseId);
    client.assessmentId = message.assessmentId;
    send(client.socket, { type: "watching", assessmentId: message.assessmentId });
    for (const student of peers((row) => row.role === "STUDENT" && row.assessmentId === message.assessmentId && Boolean(row.attemptId))) {
      send(client.socket, { type: "publisher-joined", attemptId: student.attemptId });
      send(student.socket, { type: "watcher-joined", watcherId: client.userId, attemptId: student.attemptId });
    }
    return;
  }
  if (message.type === "offer" || message.type === "answer" || message.type === "ice") {
    const target = peers((row) => row.userId === message.to && (row.attemptId === message.attemptId || row.assessmentId === client.assessmentId));
    for (const row of target) send(row.socket, { ...message, from: client.userId, attemptId: message.attemptId ?? client.attemptId });
  }
}
