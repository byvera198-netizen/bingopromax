import assert from "node:assert/strict";
import test from "node:test";
import { daysUntil, reminderForMembership } from "../workers/membership-reminders/index.mjs";

const today = new Date("2026-10-30T15:00:00.000Z");

test("avisa siete días antes, al vencimiento y semanalmente después", () => {
  const member = { status: "approved", expires_at: "2026-11-06T14:00:00.000Z", requested_at: "2026-10-01T00:00:00Z", renewal_notifications_enabled: 1 };
  assert.equal(daysUntil(member.expires_at, today), 7);
  assert.equal(reminderForMembership(member, today)?.key, "before-7-days");
  assert.equal(reminderForMembership({ ...member, expires_at: "2026-10-30T14:00:00.000Z" }, today)?.key, "expires-today");
  assert.equal(reminderForMembership({ ...member, expires_at: "2026-10-23T14:00:00.000Z" }, today)?.key, "after-7-days");
  assert.equal(reminderForMembership({ ...member, expires_at: "2026-10-29T14:00:00.000Z" }, today), null);
});

test("recuerda semanalmente las solicitudes aún no aprobadas y respeta la baja", () => {
  const pending = { status: "pending", expires_at: null, requested_at: "2026-10-23T15:00:00.000Z", renewal_notifications_enabled: 1 };
  assert.equal(reminderForMembership(pending, today)?.key, "inactive-week-1");
  assert.equal(reminderForMembership({ ...pending, requested_at: "2026-10-24T15:00:00.000Z" }, today), null);
  assert.equal(reminderForMembership({ ...pending, renewal_notifications_enabled: 0 }, today), null);
});
