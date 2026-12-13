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
KEYS='(GOOGLE_CLIENT_SECRET|BETTER_AUTH_SECRET|TURSO_AUTH_TOKEN)'
GENERIC='(secret|token|password|passwd|api[_-]?key|client[_-]?secret)'
VAL='[A-Za-z0-9_./+=-]{16,}'
GOCSPX='GOCSPX-[A-Za-z0-9_-]{20,}'
# Vùng thô (khớp rộng) để lọc nhanh; việc quyết định dựa trên GIÁ TRỊ, không dựa trên cả dòng/đường dẫn.
COARSE="$JWT|$GOCSPX|GOOGLE_CLIENT_SECRET|BETTER_AUTH_SECRET|TURSO_AUTH_TOKEN|[Ss][Ee][Cc][Rr][Ee][Tt]|[Tt][Oo][Kk][Ee][Nn]|[Pp][Aa][Ss][Ss]"
# Placeholder CHỈ áp dụng cho giá trị (SEC-12): từ "placeholder"/"example" ở dòng hay đường dẫn không được miễn.
PLACEHOLDER_VALUE='^(replace-with|your-|changeme|xxxx|dev-?secret|prodsim)|placeholder$|^process\.env|canary|^t{16,}$|^s{16,}$|^d{16,}$|^r{16,}$|^x{16,}$|secret-value$|^(example|test|ci|e2e)[-_]'

# Đọc dòng từ stdin (định dạng "đường/dẫn:số:nội dung" nếu $1=tree, ngược lại là nội dung).
# In dòng nghi ngờ khi có JWT/GOCSPX, hoặc khi có giá trị gán (không phải placeholder) cho tên khoá nhạy cảm.
suspicious_lines() {
  local mode="$1" line content v
  while IFS= read -r line; do
    content="$line"
    [ "$mode" = tree ] && content="${line#*:*:}"
    if printf '%s' "$content" | grep -qE "$JWT|$GOCSPX"; then printf '%s\n' "$line"; continue; fi
    # (a) giá trị trong dấu nháy, đứng sau tên biến hoặc từ khoá chung (secret/token/password…)
    # (b) dạng dotenv/YAML không nháy: cả dòng là `KEY=value` / `KEY: value` (chỉ với tên biến đã biết)
    while IFS= read -r v; do
      [ -n "$v" ] || continue
      printf '%s' "$v" | grep -Eiq "$PLACEHOLDER_VALUE" && continue
      printf '%s\n' "$line"; break
    done < <(
      {
        printf '%s\n' "$content" | grep -oiE "(GOOGLE_CLIENT_SECRET|BETTER_AUTH_SECRET|TURSO_AUTH_TOKEN|${GENERIC#(}[\"']?[[:space:]]*[:=][[:space:]]*[\"']${VAL}[\"']" | sed -E "s/^.*[:=][[:space:]]*[\"']//; s/[\"']\$//"
        printf '%s\n' "$content" | sed -nE "s/^[+]?[[:space:]]*(export[[:space:]]+|-[[:space:]]+)?${KEYS}[[:space:]]*[:=][[:space:]]*(${VAL})[[:space:]]*(#.*)?\$/\3/p"
      }
    )
  done
}

echo "[1/5] File nhạy cảm đang được git theo dõi"
tracked=$(git ls-files | grep -E '(^|/)\.env($|\.)|^\.data/|\.(db|sqlite|sqlite3)(-wal|-shm)?$' | grep -v '^\.env\.example$' || true)
[ -n "$tracked" ] && report "file .env/DB bị commit: $tracked"

echo "[2/5] File .env / DB từng có trong lịch sử git"
hist=$(git log --all --name-only --pretty=format: 2>/dev/null | sort -u | grep -E '(^|/)\.env($|\.)|^\.data/|\.(db|sqlite|sqlite3)(-wal|-shm)?$' | grep -v '^\.env\.example$' || true)
[ -n "$hist" ] && report "từng commit: $hist"

echo "[3/5] Cây làm việc"
git ls-files -z | grep -zv -E '^(pnpm-lock\.yaml|\.env\.example|scripts/check-secrets\.sh)$' | xargs -0 grep -IHnE "$COARSE" 2>/dev/null | cut -c1-400 | suspicious_lines tree | head -5 > "$tmp" || true
if [ -s "$tmp" ]; then report "cây làm việc có mẫu giống secret:"; mask < "$tmp" | cut -c1-160 | sed 's/^/    /'; fi

echo "[4/5] Lịch sử git (git log -p)"
git log --all -p --no-color -- . ':(exclude)pnpm-lock.yaml' ':(exclude)scripts/check-secrets.sh' 2>/dev/null | grep -aE '^\+' | grep -aE "$COARSE" | cut -c1-400 | suspicious_lines text | head -5 > "$tmp" || true
if [ -s "$tmp" ]; then report "lịch sử git chứa mẫu giống secret/token:"; mask < "$tmp" | cut -c1-160 | sed 's/^/    /'; fi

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
