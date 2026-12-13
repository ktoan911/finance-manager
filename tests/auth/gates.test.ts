import { describe, expect, it } from "vitest";
import { createOwnerGates } from "@/server/auth/gates";

const OWNER = "owner@example.com";
const users = new Map([
  ["owner", { email: "Owner@example.com", emailVerified: true }],
  ["stranger", { email: "stranger@example.com", emailVerified: true }],
  ["unverified", { email: OWNER, emailVerified: false }],
]);
const gates = createOwnerGates(OWNER, async (id) => users.get(id));

describe("owner gates", () => {
  it("validateUserInfo rejects strangers and unverified owner email on create/link", () => {
    for (const action of ["create-user", "link-account"]) {
      expect(
        gates.validateUserInfo({
          user: { email: "stranger@example.com", emailVerified: true },
          source: { action },
        }),
      ).toMatchObject({ error: "forbidden" });
      expect(
        gates.validateUserInfo({
          user: { email: OWNER, emailVerified: false },
          source: { action },
        }),
      ).toMatchObject({ error: "forbidden" });
      expect(
        gates.validateUserInfo({ user: { email: OWNER, emailVerified: true }, source: { action } }),
      ).toBeUndefined();
    }
  });
  it("beforeUserCreate blocks strangers only", async () => {
    expect(await gates.beforeUserCreate({ email: "x@example.com", emailVerified: true })).toBe(
      false,
    );
    expect(await gates.beforeUserCreate({ email: OWNER, emailVerified: false })).toBe(false);
    expect(await gates.beforeUserCreate({ email: OWNER, emailVerified: true })).toBeUndefined();
  });
  it("beforeSessionCreate checks the stored user", async () => {
    expect(await gates.beforeSessionCreate({ userId: "owner" })).toBeUndefined();
    expect(await gates.beforeSessionCreate({ userId: "stranger" })).toBe(false);
    expect(await gates.beforeSessionCreate({ userId: "unverified" })).toBe(false);
    expect(await gates.beforeSessionCreate({ userId: "missing" })).toBe(false);
  });
});
