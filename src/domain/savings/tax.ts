import { isYen, yen, type Yen } from "../money";
import { ensure } from "./errors";
import { assertRatePpm, MAX_RATE_PPM, RATE_SCALE, type RatePpm } from "./rate";

/**
 * Hồ sơ thuế lãi tiền gửi (D15). Mỗi thành phần được tính và **làm tròn xuống riêng** trên từng
 * lần trả lãi, rồi cộng lại.
 *
 * - `japan`: 15,315 % (thuế thu nhập 15 % + thuế tái thiết 0,315 %, gọi chung là phần quốc gia)
 *   và 5 % thuế cư trú (phần địa phương). Tổng 20,315 %.
 * - `exempt`: không chịu thuế (ví dụ マル優).
 * - `custom`: người dùng tự nhập một hoặc nhiều tỷ lệ (đơn vị 0,001 %).
 */
export interface TaxComponent {
  key: string;
  label: string;
  ratePpm: RatePpm;
}

export interface TaxProfile {
  kind: "japan" | "exempt" | "custom";
  components: readonly TaxComponent[];
}

export const JAPAN_TAX_PROFILE: TaxProfile = Object.freeze({
  kind: "japan",
  components: Object.freeze([
    Object.freeze({ key: "national", label: "Thuế quốc gia (15,315 %)", ratePpm: 15_315 }),
    Object.freeze({ key: "local", label: "Thuế cư trú (5 %)", ratePpm: 5_000 }),
  ]),
});

export const TAX_EXEMPT_PROFILE: TaxProfile = Object.freeze({
  kind: "exempt",
  components: Object.freeze([]),
});

/** Hồ sơ tự nhập một tỷ lệ. `customTaxProfile(20_000)` = 20 %. */
export function customTaxProfile(ratePpm: RatePpm, label = "Thuế tự nhập"): TaxProfile {
  assertRatePpm(ratePpm, "tax.ratePpm");
  return { kind: "custom", components: [{ key: "custom", label, ratePpm }] };
}

/** Tổng tỷ lệ của hồ sơ (chỉ để hiển thị; tính thuế luôn theo từng thành phần). */
export function totalTaxRatePpm(profile: TaxProfile): RatePpm {
  return profile.components.reduce((sum, c) => sum + c.ratePpm, 0);
}

export function assertTaxProfile(profile: TaxProfile): void {
  ensure(
    profile !== null && typeof profile === "object" && Array.isArray(profile.components),
    "tax phải có components[]",
  );
  ensure(
    profile.kind === "japan" || profile.kind === "exempt" || profile.kind === "custom",
    `tax.kind không hợp lệ: ${String(profile.kind)}`,
  );
  const keys = new Set<string>();
  for (const c of profile.components) {
    assertRatePpm(c.ratePpm, `tax.components[${c.key}].ratePpm`);
    ensure(typeof c.key === "string" && c.key !== "", "tax.components[].key không được rỗng");
    ensure(!keys.has(c.key), `tax.components có key trùng: ${c.key}`);
    keys.add(c.key);
  }
  ensure(totalTaxRatePpm(profile) <= MAX_RATE_PPM, "Tổng thuế suất không được vượt 100 %");
}

export interface TaxBreakdown {
  /** Lãi trước thuế. */
  gross: Yen;
  /** Thuế từng thành phần, cùng thứ tự với `profile.components`. */
  components: readonly { key: string; amount: Yen }[];
  tax: Yen;
  net: Yen;
}

/**
 * Thuế trên **một lần trả lãi**. Mỗi thành phần = `floor(gross × rate / 100.000)`.
 * Ví dụ hồ sơ Nhật, lãi ¥3.000: quốc gia floor(459,45) = 459, địa phương 150 → thuế 609, ròng 2.391.
 */
export function taxInterest(gross: Yen, profile: TaxProfile): TaxBreakdown {
  ensure(isYen(gross) && gross >= 0, `Lãi trước thuế phải là Yen ≥ 0: ${String(gross)}`);
  const scale = BigInt(RATE_SCALE);
  const components = profile.components.map((c) => ({
    key: c.key,
    amount: yen(Number((BigInt(gross) * BigInt(c.ratePpm)) / scale)),
  }));
  const tax = yen(components.reduce((sum, c) => sum + c.amount, 0));
  return { gross, components, tax, net: yen(gross - tax) };
}
