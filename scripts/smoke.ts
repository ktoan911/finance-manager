/**
 * Smoke test sau deploy: `pnpm smoke -- --url https://so-tien.example.com`
 * Chỉ gửi request không cookie và không ghi dữ liệu. Ngoại lệ duy nhất: POST /api/auth/dev-login để chắc
 * chắn đường đăng nhập dev KHÔNG tồn tại (đúng ra trả 404, không tạo gì).
 * Exit 1 nếu có kiểm tra thất bại.
 */
interface Check {
  name: string;
  run: () => Promise<string | null>; // null = đạt; chuỗi = lý do thất bại
}

function parseUrl(argv: string[]): URL {
  const i = argv.indexOf("--url");
  const raw = i >= 0 ? argv[i + 1] : process.env.SMOKE_URL;
  if (!raw) {
    console.error("Cách dùng: pnpm smoke -- --url <URL>  (hoặc đặt SMOKE_URL)");
    process.exit(2);
  }
  return new URL(raw);
}

const base = parseUrl(process.argv.slice(2));
const isHttps = base.protocol === "https:";

function get(path: string, init: RequestInit = {}) {
  return fetch(new URL(path, base), { redirect: "manual", ...init });
}

const checks: Check[] = [
  {
    name: "/ chưa đăng nhập → chuyển hướng /login",
    run: async () => {
      const res = await get("/");
      const loc = res.headers.get("location") ?? "";
      if (![301, 302, 303, 307, 308].includes(res.status)) return `status ${res.status}`;
      return new URL(loc, base).pathname === "/login" ? null : `location=${loc}`;
    },
  },
  {
    // Cổng thật (SEC-11): cookie giả vượt qua proxy (chỉ kiểm có cookie), nên phải do requireOwner() từ chối.
    name: "cookie session giả → requireOwner() chuyển về /login (không chỉ proxy)",
    run: async () => {
      const forged =
        "better-auth.session_token=forged.forged; __Secure-better-auth.session_token=forged.forged";
      const res = await get("/", { headers: { cookie: forged } });
      const loc = res.headers.get("location") ?? "";
      if (![301, 302, 303, 307, 308].includes(res.status)) return `status ${res.status}`;
      return new URL(loc, base).pathname === "/login" ? null : `location=${loc}`;
    },
  },
  {
    name: "/login → 200",
    run: async () => {
      const res = await get("/login");
      return res.status === 200 ? null : `status ${res.status}`;
    },
  },
  {
    name: "/api/* (trừ auth) không cookie → 401 + Cache-Control no-store",
    run: async () => {
      for (const path of ["/api/smoke-probe", "/api/export"]) {
        const res = await get(path);
        if (res.status !== 401) return `${path}: status ${res.status}`;
        const cc = res.headers.get("cache-control") ?? "";
        if (!/no-store/i.test(cc)) return `${path}: cache-control="${cc}"`;
      }
      return null;
    },
  },
  {
    name: "route xuất CSV / sao lưu không cookie → 401 + no-store (không lộ dữ liệu)",
    run: async () => {
      for (const path of ["/api/export/transactions.csv", "/api/backup"]) {
        const res = await get(path);
        if (res.status !== 401) return `${path}: status ${res.status}`;
        const cc = res.headers.get("cache-control") ?? "";
        if (!/no-store/i.test(cc)) return `${path}: cache-control="${cc}"`;
        if (/attachment/i.test(res.headers.get("content-disposition") ?? "")) {
          return `${path}: có Content-Disposition attachment khi chưa đăng nhập`;
        }
      }
      return null;
    },
  },
  {
    name: "header bảo mật trên /login",
    run: async () => {
      const h = (await get("/login")).headers;
      const problems: string[] = [];
      const csp = h.get("content-security-policy") ?? "";
      if (!/frame-ancestors 'none'/.test(csp)) problems.push("CSP thiếu frame-ancestors 'none'");
      if (!/default-src 'self'/.test(csp)) problems.push("CSP thiếu default-src 'self'");
      if (/'unsafe-eval'/.test(csp)) problems.push("CSP có 'unsafe-eval'");
      if ((h.get("x-frame-options") ?? "").toUpperCase() !== "DENY")
        problems.push("X-Frame-Options");
      if ((h.get("x-content-type-options") ?? "").toLowerCase() !== "nosniff")
        problems.push("X-Content-Type-Options");
      if (!h.get("referrer-policy")) problems.push("Referrer-Policy");
      if (!h.get("permissions-policy")) problems.push("Permissions-Policy");
      if (h.get("x-powered-by")) problems.push("lộ X-Powered-By");
      if (isHttps && !/max-age=\d{7,}/.test(h.get("strict-transport-security") ?? "")) {
        problems.push("thiếu Strict-Transport-Security");
      }
      return problems.length ? problems.join("; ") : null;
    },
  },
  {
    name: "dev-login không tồn tại (404)",
    run: async () => {
      const res = await get("/api/auth/dev-login", { method: "POST" });
      return res.status === 404 ? null : `status ${res.status} (phải 404)`;
    },
  },
  {
    name: "/api/auth/get-session không cookie → không có session",
    run: async () => {
      const res = await get("/api/auth/get-session");
      const body = (await res.text()).trim();
      return res.status === 200 && (body === "null" || body === "")
        ? null
        : `status ${res.status} body=${body.slice(0, 40)}`;
    },
  },
];

let failed = 0;
console.log(`Smoke test: ${base.origin}`);
for (const c of checks) {
  try {
    const reason = await c.run();
    console.log(`${reason === null ? "✓" : "✗"} ${c.name}${reason ? `  → ${reason}` : ""}`);
    if (reason !== null) failed++;
  } catch (e) {
    console.log(`✗ ${c.name}  → lỗi: ${(e as Error).message}`);
    failed++;
  }
}
console.log(failed ? `\n${failed} kiểm tra thất bại` : "\nTất cả đạt");
process.exit(failed ? 1 : 0);

export {};
