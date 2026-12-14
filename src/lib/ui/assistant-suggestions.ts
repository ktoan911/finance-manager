/**
 * Gợi ý câu hỏi cho trợ lý theo trang đang xem (D26). Hàm thuần: chỉ dựa vào đường dẫn và hàm
 * định dạng tiền (JPY/VND) để ví dụ số tiền đúng đơn vị của sổ.
 */
import type { Currency } from "@/domain/money";

export interface AssistantPageContext {
  /** Tên trang hiển thị trong panel ("Đang xem: Ngân sách"). */
  page: string;
  suggestions: string[];
}

type Format = (amount: number) => string;

/** `example(jpy)`: số ví dụ theo đơn vị sổ (VND nhân 100 như copy-vi-currency). */
interface Ctx {
  money: Format;
  example: (jpy: number) => number;
}

const RULES: { prefix: string; build: (c: Ctx) => AssistantPageContext }[] = [
  {
    prefix: "/ngan-sach",
    build: ({ money, example }) => ({
      page: "Ngân sách",
      suggestions: [
        "Kỳ tới nên đặt hạn mức từng danh mục thế nào?",
        "Danh mục nào hay vượt hạn mức nhất?",
        `Muốn tiết kiệm ${money(example(50_000))} mỗi kỳ thì cắt ở đâu?`,
        "Ngân sách kỳ này còn bao nhiêu?",
      ],
    }),
  },
  {
    prefix: "/quy-muc-tieu",
    build: ({ money, example }) => ({
      page: "Quỹ mục tiêu",
      suggestions: [
        "Mỗi kỳ cần nạp bao nhiêu để kịp hạn các quỹ?",
        "Quỹ nào đang chậm so với hạn?",
        `Muốn có ${money(example(1_000_000))} sau 12 tháng thì mỗi tháng cần bao nhiêu?`,
      ],
    }),
  },
  {
    prefix: "/tiet-kiem",
    build: ({ money, example }) => ({
      page: "Tiết kiệm",
      suggestions: [
        `Muốn có ${money(example(1_000_000))} sau 12 tháng thì mỗi tháng cần bao nhiêu?`,
        "Mỗi kỳ mình tiết kiệm được tối đa bao nhiêu?",
        "Phương án tiết kiệm mạnh khác cân bằng ở đâu?",
      ],
    }),
  },
  {
    prefix: "/giao-dich",
    build: ({ money, example }) => ({
      page: "Giao dịch",
      suggestions: [
        "Tháng này tiêu gì nhiều nhất?",
        `Ghi giúp: hôm nay ăn trưa ${money(example(1_200))} bằng tiền mặt`,
        "Có khoản chi nào bất thường gần đây không?",
      ],
    }),
  },
  {
    prefix: "/dong-tien",
    build: () => ({
      page: "Dòng tiền",
      suggestions: [
        "Có đủ tiền đến kỳ lương không?",
        "Ngày nào số dư thấp nhất, vì sao?",
        "Sắp tới có khoản nào lớn phải trả?",
      ],
    }),
  },
  {
    prefix: "/bao-cao",
    build: () => ({
      page: "Báo cáo",
      suggestions: [
        "So với kỳ trước mình chi nhiều hơn ở đâu?",
        "Xu hướng chi 6 kỳ gần đây thế nào?",
      ],
    }),
  },
  {
    prefix: "/tai-khoan",
    build: () => ({
      page: "Tài khoản",
      suggestions: [
        "Tổng số dư các tài khoản là bao nhiêu?",
        "Thẻ tín dụng kỳ này phải trả bao nhiêu?",
      ],
    }),
  },
];

const DEFAULT = ({ money, example }: Ctx): AssistantPageContext => ({
  page: "Trang chủ",
  suggestions: [
    "Tháng này tiêu gì nhiều?",
    `Muốn tiết kiệm ${money(example(50_000))}/tháng`,
    "Còn tiêu được bao nhiêu đến kỳ lương?",
    "Cách ghi giao dịch thẻ tín dụng thế nào?",
  ],
});

export function assistantContextFor(
  pathname: string,
  money: Format,
  currency: Currency,
): AssistantPageContext {
  const ctx: Ctx = { money, example: (jpy) => (currency === "VND" ? jpy * 100 : jpy) };
  const rule = RULES.find((r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`));
  if (rule) return rule.build(ctx);
  if (pathname === "/tong-quan") return { ...DEFAULT(ctx), page: "Tổng quan" };
  return DEFAULT(ctx);
}
