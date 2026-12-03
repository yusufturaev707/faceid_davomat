import { describe, it, expect } from "vitest";
import { PERM, P } from "./permissions";

describe("permissions catalog", () => {
  it("P va PERM bir xil obyekt", () => {
    expect(P).toBe(PERM);
  });

  it("barcha codename'lar <group>:<action> formatida", () => {
    for (const code of Object.values(PERM)) {
      expect(code).toMatch(/^[a-z_]+:[a-z_]+$/);
    }
  });

  it("takroriy codename yo'q", () => {
    const codes = Object.values(PERM);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("kritik permission'lar mavjud", () => {
    expect(PERM.USER_READ).toBe("user:read");
    expect(PERM.ROLE_UPDATE).toBe("role:update");
    expect(PERM.STUDENT_LOG_CREATE).toBe("student_log:create");
  });

  it("«Hududni o'zgartirish» codename'lari backend bilan bir xil", () => {
    expect(PERM.STUDENT_CHANGE_ZONE).toBe("student:change_zone");
    expect(PERM.STATISTICS_CHANGED_ZONE).toBe("statistics:changed_zone");
  });

  it("«Arizalarni yangilash» codename'i backend bilan bir xil", () => {
    expect(PERM.TEST_SESSION_SYNC_APPLICATIONS).toBe("test_session:sync_applications");
  });
});
