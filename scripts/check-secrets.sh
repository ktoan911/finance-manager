#!/usr/bin/env bash
# Quét rò rỉ bí mật (D9). Exit 1 nếu thấy. Chạy: pnpm check:secrets
# Quét: cây làm việc, lịch sử git (git log -p), .next/static (nếu đã build), file .env / DB bị commit.
# Biến môi trường tuỳ chọn: SECRET_VALUES="giá trị1 giá trị2" để dò thêm giá trị cụ thể
# (mặc định đọc BETTER_AUTH_SECRET, GOOGLE_CLIENT_SECRET, TURSO_AUTH_TOKEN từ môi trường nếu có).
set -u
cd "$(dirname "$0")/.."
fail=0
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
# Che giá trị trong output để báo cáo không tự làm lộ secret.
mask() { sed -E 's/([A-Za-z0-9_-]{3})[A-Za-z0-9_.+=\/-]{12,}/\1…[che]/g'; }
report() { echo "✗ $1"; fail=1; }

# JWT (token Turso): ba đoạn base64url, đoạn đầu bắt đầu eyJ
JWT='eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'
# Gán giá trị thật cho secret: KEY=giá_trị (bỏ qua placeholder, ví dụ trong .env.example/test/docs)
KEYS='(GOOGLE_CLIENT_SECRET|BETTER_AUTH_SECRET|TURSO_AUTH_TOKEN)'
ASSIGN="${KEYS}[\"']?[[:space:]]*[:=][[:space:]]*[\"'][A-Za-z0-9_./+=-]{16,}[\"']|^[+]?[[:space:]]*(export[[:space:]]+)?${KEYS}=[A-Za-z0-9_./+=-]{16,}[[:space:]]*\$"
GOCSPX='GOCSPX-[A-Za-z0-9_-]{20,}'
PLACEHOLDER='replace-with|your-|example|placeholder|changeme|<|xxxx|canary|process\.env|dev-?secret|t{20,}|s{20,}|secret-value'

echo "[1/5] File nhạy cảm đang được git theo dõi"
tracked=$(git ls-files | grep -E '(^|/)\.env($|\.)|^\.data/|\.(db|sqlite|sqlite3)(-wal|-shm)?$' | grep -v '^\.env\.example$' || true)
[ -n "$tracked" ] && report "file .env/DB bị commit: $tracked"

echo "[2/5] File .env / DB từng có trong lịch sử git"
hist=$(git log --all --name-only --pretty=format: 2>/dev/null | sort -u | grep -E '(^|/)\.env($|\.)|^\.data/|\.(db|sqlite|sqlite3)(-wal|-shm)?$' | grep -v '^\.env\.example$' || true)
[ -n "$hist" ] && report "từng commit: $hist"

scan_text() { # $1=nhãn; stdin=văn bản (dòng có thể kèm tiền tố tệp)
  local hits
  hits=$(grep -E "$JWT|$GOCSPX|$ASSIGN" | grep -Eiv "$PLACEHOLDER" | cut -c1-160 | head -5 || true)
  if [ -n "$hits" ]; then report "$1 chứa mẫu giống secret/token:"; echo "$hits" | mask | sed 's/^/    /'; fi
}

echo "[3/5] Cây làm việc"
git ls-files -z | grep -zv -E '^(pnpm-lock\.yaml|\.env\.example|scripts/check-secrets\.sh)$' | xargs -0 grep -IHnE "$JWT|$GOCSPX|$ASSIGN" 2>/dev/null | grep -Eiv "$PLACEHOLDER" | cut -c1-160 | head -5 > "$tmp" || true
if [ -s "$tmp" ]; then report "cây làm việc có mẫu giống secret:"; mask < "$tmp" | sed 's/^/    /'; fi

echo "[4/5] Lịch sử git (git log -p)"
git log --all -p --no-color -- . ':(exclude)pnpm-lock.yaml' ':(exclude)scripts/check-secrets.sh' 2>/dev/null | grep -E '^\+' | scan_text "lịch sử git"

echo "[5/5] .next/static (bundle trình duyệt)"
if [ -d .next/static ]; then
  grep -rIlE "$JWT|$GOCSPX" .next/static >/dev/null 2>&1 && report ".next/static có mẫu JWT/GOCSPX"
  grep -rIEho "TURSO_[A-Z_]+|GOOGLE_CLIENT_SECRET" .next/static 2>/dev/null | sort -u | grep -q . && report ".next/static chứa tên biến TURSO_*/GOOGLE_CLIENT_SECRET"
  # (BETTER_AUTH_SECRET dưới dạng tên do thư viện Better Auth bundle vào client là đã biết; chỉ cấm GIÁ TRỊ.)
  for v in ${SECRET_VALUES:-} "${BETTER_AUTH_SECRET:-}" "${GOOGLE_CLIENT_SECRET:-}" "${TURSO_AUTH_TOKEN:-}"; do
    [ ${#v} -ge 8 ] && grep -rIlF -- "$v" .next/static >/dev/null 2>&1 && report ".next/static chứa giá trị secret (độ dài ${#v})"
  done
else
  echo "    (bỏ qua: chưa có .next/static, chạy pnpm build trước để quét bundle)"
fi

if [ $fail -ne 0 ]; then echo; echo "check-secrets: PHÁT HIỆN vấn đề (exit 1)"; exit 1; fi
echo "check-secrets: sạch"
