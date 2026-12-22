# Smart Finance

Ứng dụng web quản lý tài chính cá nhân: ghi chép thu/chi, ngân sách, mục tiêu tiết kiệm,
báo cáo trực quan, phát hiện chi tiêu bất thường, phân tích & dự báo, trợ lý AI hỗ trợ
giải thích số liệu, và **phân loại giao dịch bằng AI** (đề xuất, người dùng xác nhận).

---

## 1. Tính năng

**Tài khoản & giao dịch**

- Đăng ký/đăng nhập bằng email + mật khẩu; phiên JWT lưu trong cookie **HttpOnly**.
- Nhiều tài khoản (tiền mặt, ngân hàng, ví điện tử) với số dư ban đầu và số dư hiện tại.
- Ghi chép giao dịch thu/chi, danh mục mặc định (system) + danh mục tùy chỉnh.
- Chuyển khoản nội bộ giữa hai tài khoản được lưu thành **hai bút toán liên kết**, không tính vào thu nhập/chi tiêu.
- Lọc theo loại, khoảng thời gian, tài khoản, danh mục, từ khóa; phân trang có giới hạn trang tối đa.
- Đa tiền tệ **không quy đổi**: số tiền khác loại tiền tệ không bao giờ được cộng chung;
  giao dịch phải cùng loại tiền với tài khoản, tài khoản đã có giao dịch không đổi được loại tiền.

**Ngân sách & mục tiêu**

- Ngân sách theo tháng (tổng hoặc theo danh mục), ngưỡng cảnh báo tùy chỉnh (ví dụ 80%, 100%).
- Cảnh báo chỉ ghi nhận một lần cho mỗi ngưỡng trong tháng.
- Mục tiêu tiết kiệm với số tiền mục tiêu, hạn chót và các lần đóng góp (thao tác ghi được
  khóa theo mục tiêu để tránh mất cập nhật khi ghi đồng thời).
- Theo dõi tiến độ tiết kiệm: đúng tiến độ/chậm/quá hạn, kỳ vọng theo thời gian, dự phóng
  theo nhịp đóng góp thực tế, lịch sử đóng góp.
- Mô phỏng kế hoạch (số tiền/tháng, hạn chót, số tiền mục tiêu, ngân sách nhiều mục tiêu)
  và xem trước/áp dụng điều chỉnh mục tiêu.
- **Lập kế hoạch cho mục tiêu mới** (`POST /savings/plans/preview`, trang Mục tiêu và chat):
  đánh giá mức góp có vừa sức không, khoản có thể giảm chi, và phương án thay thế (kéo dài, hạ
  mục tiêu). Quy tắc nằm ở `ADVISOR_RULES` trong `savings/savings-advisor.ts`: giảm tối đa 30%
  nhóm linh hoạt, 15% nhóm hỗn hợp, 0% nhóm thiết yếu, không dưới tháng chi thấp có thật, giữ
  20% dự phòng. Không lưu gì; nút "Tạo mục tiêu"/"Đặt ngân sách" chỉ mở form điền sẵn.

**Cảnh báo chi tiêu**

- Quét bất thường theo dữ liệu của chính người dùng với 3 bộ phát hiện:
  - `LARGE_TRANSACTION`: robust z-score (median/MAD) so với lịch sử chi tiêu 180 ngày;
    khi MAD = 0 dùng ngưỡng tỷ lệ.
  - `CATEGORY_SPIKE`: so sánh cùng số ngày trong tháng với các tháng tham chiếu cùng số ngày.
  - `POSSIBLE_DUPLICATE`: hai giao dịch cùng tài khoản, loại, số tiền, tiền tệ trong vòng 24 giờ.
- Mỗi cảnh báo có mức độ, trạng thái (mở/đã xem/đã bỏ qua/đánh dấu bình thường), phần giải
  thích tiếng Việt dựng lại từ `facts` đã lưu và chống trùng bằng `dedupeKey` unique.
- Có giới hạn quét tường minh; khi chạm giới hạn, kết quả trả `truncated` thay vì báo "hoàn tất".
- Đây là gợi ý để người dùng kiểm tra — hệ thống không tự xóa/gộp giao dịch và không kết luận gian lận.

**Báo cáo & phân tích**

- Tổng thu/chi/số dư, phân bố theo danh mục, xu hướng theo ngày/tuần/tháng, so sánh kỳ trước.
- **Insights**: tổng quan tháng hiện tại (gồm tỷ lệ tiết kiệm, so với tháng trước), chuỗi
  nhiều tháng, biến động theo danh mục, **đề xuất mức tiết kiệm hàng tháng** (M2c) từ dữ liệu
  các tháng đã hoàn tất.
- **Hồ sơ chi tiêu** (`GET /insights/spending-profile`, dữ liệu cho kế hoạch tiết kiệm): với mỗi danh mục
  trong 6 tháng đã kết thúc, tính trung vị, tứ phân vị dưới, xu hướng 3 tháng gần nhất so với
  3 tháng trước, khoản định kỳ hàng tháng và nhóm thiết yếu/hỗn hợp/linh hoạt. Dưới 3 tháng có
  dữ liệu thì trả `insufficient_data`. Thuần quy tắc, không dùng LLM, không ghi dữ liệu.
- **Xu hướng nâng cao (M3a)**: overview/trends/income/expenses/period-comparison theo kỳ
  tháng, quý, năm hoặc khoảng tùy chọn; tháng không có giao dịch hiển thị là "không có dữ liệu".
  Kỳ đang diễn ra được so với đúng số ngày đã trôi qua của kỳ trước (`partial: true`).
- **Danh mục & ngân sách (M3b)**: tổng hợp theo danh mục (kể cả danh mục đã lưu trữ nếu có
  lịch sử), nhịp chi tiêu ngân sách và dự phóng ngày cạn hạn mức (`budget-pace`).
- **Dự báo (M3c)**: 3 mô hình minh bạch (`historical_average`, `weighted_moving_average`,
  `linear_trend`) chọn bằng rolling-origin backtest MAE trên các tháng đã hoàn tất; kèm
  chất lượng dữ liệu, độ tin cậy, giả định, giới hạn và các lát cắt income/expenses/cash-flow.
  Không đủ lịch sử thì trả `insufficient_data`, không đoán bừa. Đây là thống kê, không phải AI.
- **Sức khỏe tài chính (M3d)**: điểm 0–100 theo 5 nhóm trọng số (dòng tiền 25, ngân sách 20,
  tiết kiệm 20, ổn định 20, rủi ro dự báo 15), tính lại theo phần trọng số có đủ dữ liệu,
  kèm breakdown, khuyến nghị và lịch sử (chỉ tái dựng được 2 nhóm từ dữ liệu lưu).

**Trợ lý AI**

- **Trợ lý tiết kiệm** (`/ai/savings/*`) và **Trợ lý phân tích** (`/ai/analytics/*`), dùng
  chung hạ tầng hội thoại lưu DB (`/ai/conversations` + `/ai/conversations/:id/messages`).
- Mọi số liệu tài chính do backend tính tất định; LLM (nếu bật) **chỉ diễn giải** và chọn
  trích dẫn từ danh sách evidence cho trước, không thể ghi dữ liệu (`canModifyData: false`).
- `LLM_PROVIDER=disabled` (mặc định): mọi câu trả lời đến từ bộ fallback tất định, không có
  dữ liệu nào rời khỏi server. Bật `anthropic` cần `LLM_API_KEY`; chỉ số liệu tổng hợp và khóa
  evidence được gửi đi, UI hiển thị `disclosure` cho biết nguồn câu trả lời.
- Phản hồi của model được kiểm tra trước khi dùng (chỉ được nhắc số liệu/evidence hợp lệ);
  lỗi, timeout hoặc JSON không hợp lệ → tự động chuyển sang fallback tất định.
- Trợ lý tiết kiệm hiểu câu hỏi về mục tiêu mới ("tiết kiệm 20 triệu mua laptop trong 6 tháng",
  luôn hỏi lại để xác nhận trước khi tính), về giảm chi và lý do của từng danh mục. Câu hỏi về
  sức khỏe tài chính trong hội thoại tiết kiệm do trợ lý phân tích trả lời.
- Widget trò chuyện nổi trên giao diện (`AiChatWidget`), có lịch sử hội thoại, gửi kèm tiền tệ
  và mốc tháng khi người dùng đang xem đúng một tháng lịch.

**Nhập / xuất CSV**

- Tải file mẫu, upload CSV, **xem trước** từng dòng (hợp lệ/không hợp lệ/trùng lặp) trước khi xác nhận.
- Chống trùng bằng SHA-256 trên nội dung nghiệp vụ của giao dịch; commit idempotent (hai lần
  commit đồng thời chỉ một lần thành công, lần còn lại nhận `409`).
- Xuất CSV có chống **CSV formula injection** (ô bắt đầu bằng `= + - @` được escape).
- Dọn preview cũ bằng CLI `imports:purge` (mặc định 30 ngày, có `--dry-run`).

**AI phân loại giao dịch**

- Mô hình TF-IDF (char n-gram) + Logistic Regression, taxonomy 11 danh mục dùng chung giữa API và UI.
- Dataset tổng hợp chia theo template group; so sánh **3 phương pháp** (keyword baseline,
  TF-IDF + LR, TF-IDF + calibrated LinearSVC) trên tập test held-out.
- Ngưỡng tin cậy **0.50** chọn trên validation; gợi ý dưới ngưỡng trả `low_confidence` kèm
  tối đa 3 phương án thay thế để người dùng chọn.
- Gợi ý danh mục kèm độ tin cậy; giao diện cho phép **Chấp nhận** hoặc **Sửa** và ghi lại phản hồi.
- Thu thập phản hồi chỉ khi người dùng bật `allowAiResearch`; xuất JSONL đã khử định danh.
- API gateway trong NestJS có timeout, cache model info và **fallback** khi AI service không sẵn sàng.

---

## 2. Kiến trúc

```text
┌──────────────┐     /api/v1 (cookie HttpOnly)     ┌──────────────┐
│  React SPA   │ ────────────────────────────────▶ │  NestJS API  │
│ Vite + TS    │ ◀──────────────────────────────── │  (REST)      │
└──────────────┘                                   └──────┬───────┘
                                                          │ Prisma
                                                   ┌──────▼───────┐
                                                   │ PostgreSQL 16│
                                                   └──────────────┘
                                                          │ HTTP (timeout + fallback)
                                                   ┌──────▼───────┐
                                                   │   FastAPI    │
                                                   │ TF-IDF + LR  │
                                                   └──────────────┘
                                                          │ (tùy chọn, mặc định tắt)
                                                   ┌──────▼───────┐
                                                   │ Anthropic API│
                                                   └──────────────┘
```

| Thành phần              | Công nghệ                                                                                                                        |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`              | React 18, TypeScript, Vite, Tailwind CSS, React Router, TanStack Query, React Hook Form, Zod, Recharts                           |
| `apps/api`              | NestJS 11, Prisma 6, PostgreSQL 16, class-validator, Swagger, JWT cookie, helmet, throttling, luxon                              |
| `apps/ai-service`       | Python 3.13, FastAPI, scikit-learn, joblib                                                                                       |
| `packages/shared-types` | Kiểu dữ liệu, DTO và taxonomy dùng chung (build CJS + ESM)                                                                       |
| Trợ lý LLM (tùy chọn)   | `LLM_PROVIDER=anthropic` gọi API Anthropic; mặc định `disabled` với fallback tất định                                            |
| Hạ tầng                 | Docker Compose, nginx (phục vụ SPA + proxy `/api`), GitHub Actions, ESLint, Prettier, Jest/Supertest, Vitest, Playwright, Pytest |

Các quyết định kiến trúc chính được ghi lại trong [docs/DECISIONS.md](docs/DECISIONS.md)
(ADR-001 → ADR-030) và [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## 3. Cấu trúc repository

```text
apps/
  api/              NestJS API, Prisma client, unit + e2e tests
  web/              React SPA, Vitest tests, Playwright E2E
  ai-service/       FastAPI classifier, dataset, model artifacts, evaluation scripts
packages/
  shared-types/     DTO types, hằng số và AI taxonomy dùng chung
prisma/
  schema.prisma     Mô hình dữ liệu
  migrations/       Migration SQL (8 migration)
  seed.ts           System categories + demo data (opt-in)
deploy/             entrypoint API, cấu hình nginx (security headers + CSP)
docs/               Tài liệu dự án (kiến trúc, API, AI, vận hành, báo cáo Phase 6/7…)
scripts/            audit-policy.mjs (chính sách dependency audit cho CI)
security/           audit-allowlist.json (ngoại lệ có lý do + ngày hết hạn)
```

Các module API chính trong `apps/api/src/modules/`:

| Module                                   | Phụ trách                                                             |
| ---------------------------------------- | --------------------------------------------------------------------- |
| `auth`, `users`                          | Xác thực, hồ sơ, export dữ liệu, xóa tài khoản, đồng ý nghiên cứu AI  |
| `accounts`, `categories`, `transactions` | Tài khoản, danh mục, giao dịch, chuyển khoản nội bộ                   |
| `budgets`, `goals`                       | Ngân sách theo tháng, mục tiêu tiết kiệm và các khoản đóng góp        |
| `imports`                                | Upload/preview/commit CSV, template, xuất CSV                         |
| `alerts`                                 | Quét và quản lý cảnh báo chi tiêu bất thường                          |
| `analytics`                              | Summary, by-category, trend, comparison                               |
| `analytics-trends`                       | Overview, trends, income, expenses, period-comparison                 |
| `analytics-category-budget`              | Categories, budgets, budget-pace                                      |
| `analytics-forecast`                     | Dự báo thu/chi/dòng tiền/số dư cuối tháng                             |
| `analytics-financial-health`             | Điểm sức khỏe tài chính, breakdown, lịch sử                           |
| `insights`                               | Insights tháng, danh mục, hồ sơ chi tiêu, đề xuất tiết kiệm (M2c)     |
| `savings`                                | Tiến độ, lịch sử đóng góp, mô phỏng, điều chỉnh, kế hoạch mới (M2d)   |
| `ai`                                     | Phân loại giao dịch, feedback, hai trợ lý AI, hội thoại, LLM provider |

---

## 4. Chạy nhanh bằng Docker Compose

Yêu cầu: Docker Desktop (Compose v2).

```bash
cp .env.example .env
# Sinh JWT secret rồi dán vào .env:
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

docker compose up --build
```

| Dịch vụ    | URL                                                      |
| ---------- | -------------------------------------------------------- |
| Web        | http://localhost:5173                                    |
| API        | http://localhost:3000/api/v1                             |
| Swagger    | http://localhost:3000/api/docs                           |
| AI service | http://localhost:8000/docs (bind `127.0.0.1` trên host)  |
| PostgreSQL | `localhost:5432` (user/password mặc định `smartfinance`) |

Tạo dữ liệu demo (tùy chọn, có thể chạy lại an toàn):

```bash
docker compose --profile tools run --rm seed
```

Tài khoản demo được tạo khi `SEED_DEMO=true`: `demo@smartfinance.local` / `Demo1234!`, kèm giao dịch của
7 tháng đã kết thúc và tháng hiện tại đến hôm nay (`prisma/demo-data.ts`)
(có thể đổi bằng `DEMO_EMAIL` / `DEMO_PASSWORD`). **Không bật seed demo trên môi trường công khai.**

Dừng và xóa toàn bộ dữ liệu Docker (thao tác phá hủy, chỉ dùng khi bạn chắc chắn):

```bash
docker compose down -v
```

> Ghi chú: Dockerfile API/AI/web đều có `HEALTHCHECK`; Compose chờ `db` và `ai` healthy trước khi
> chạy `api`, chờ `api` healthy trước khi chạy `web`. Entrypoint API chạy `prisma migrate deploy`
> (không reset) trước khi khởi động Node. Quy trình triển khai production, backup/restore và xử lý
> sự cố: xem [docs/OPERATIONS.md](docs/OPERATIONS.md).

---

## 5. Phát triển cục bộ (không Docker)

Yêu cầu: Node.js ≥ 20, npm ≥ 9, PostgreSQL ≥ 16, Python 3.12+.

```bash
npm install                     # cài workspace + build shared-types
cp .env.example .env            # sửa DATABASE_URL trỏ tới PostgreSQL của bạn

npx prisma generate             # tạo Prisma Client (cần làm sau khi cài dependency)
npx prisma migrate deploy       # hoặc: npx prisma migrate dev khi phát triển schema
npm run prisma:seed             # tạo 11 system categories (không tạo demo data)
```

Chạy song song API và web:

```bash
npm run dev                     # API :3000, web :5173 (Vite proxy /api → :3000)
```

Chạy AI service:

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate — macOS/Linux: source .venv/bin/activate
pip install -r apps/ai-service/requirements.txt
python -m uvicorn app.main:app --app-dir apps/ai-service --reload --port 8000
# hoặc: npm run dev:ai
```

Nếu AI service chưa chạy, API vẫn hoạt động: endpoint gợi ý trả `model_not_ready` và UI
cho phép chọn danh mục thủ công. Trợ lý AI cũng chạy được khi `LLM_PROVIDER=disabled`
(fallback tất định từ dữ liệu người dùng).

### Biến môi trường

Xem [.env.example](.env.example). Các biến quan trọng:

| Biến                                                  | Mô tả                                                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                        | Chuỗi kết nối PostgreSQL của ứng dụng                                                                   |
| `TEST_DATABASE_URL`                                   | Database riêng cho e2e API (bị truncate giữa các test)                                                  |
| `JWT_SECRET`                                          | Bắt buộc, tối thiểu 32 ký tự                                                                            |
| `JWT_EXPIRES_IN`                                      | Thời hạn phiên (cookie và JWT dùng chung TTL), mặc định `7d`                                            |
| `WEB_ORIGIN`                                          | Origin được phép gọi API / gửi cookie (CSRF); bắt buộc và không chấp nhận `*` khi `NODE_ENV=production` |
| `COOKIE_SECURE`                                       | `true` khi chạy sau HTTPS (bắt buộc ở `NODE_ENV=production`)                                            |
| `AI_SERVICE_URL`, `AI_TIMEOUT_MS`                     | Địa chỉ (phải là http/https URL) và timeout của AI service                                              |
| `AI_MODEL_VERSION`                                    | Nhãn model version dự phòng khi AI service không trả về                                                 |
| `LLM_PROVIDER`                                        | `disabled` (mặc định) hoặc `anthropic`                                                                  |
| `LLM_API_KEY`, `LLM_MODEL`, `LLM_BASE_URL`            | Bật trợ lý LLM; không bao giờ commit hoặc ghi log key                                                   |
| `LLM_TIMEOUT_MS`, `LLM_MAX_RETRIES`, `LLM_MAX_TOKENS` | Giới hạn được kiểm tra khi khởi động (1000–60000 ms, 0–3 lần, 256–8192 token)                           |
| `SEED_DEMO`                                           | `true` để tạo dữ liệu demo (mặc định tắt)                                                               |
| `IMPORT_PREVIEW_RETENTION_DAYS`                       | Số ngày giữ preview CSV chưa commit cho CLI `imports:purge` (mặc định 30)                               |

Không commit `.env`, API key hoặc dữ liệu cá nhân. Khi `LLM_PROVIDER=anthropic`, thiếu
`LLM_API_KEY` sẽ làm API từ chối khởi động thay vì âm thầm tắt trợ lý.

---

## 6. Scripts

| Lệnh                                            | Ý nghĩa                                               |
| ----------------------------------------------- | ----------------------------------------------------- |
| `npm run dev`                                   | API + web ở chế độ watch                              |
| `npm run dev:ai`                                | AI service với uvicorn `--reload`                     |
| `npm run build`                                 | Build shared-types → API → web                        |
| `npm run lint` / `npm run format`               | ESLint flat config / Prettier                         |
| `npm run typecheck`                             | `tsc --noEmit` cho tất cả workspace                   |
| `npm test`                                      | Unit test API (Jest) + web (Vitest)                   |
| `npm run test:e2e`                              | E2E API với PostgreSQL thật (cần `TEST_DATABASE_URL`) |
| `npm run test:e2e -w @smart-finance/web`        | E2E trình duyệt Playwright (DB `smart_finance_e2e`)   |
| `npm run test:e2e:ui -w @smart-finance/web`     | Playwright ở chế độ UI                                |
| `npm run prisma:migrate` / `prisma:deploy`      | Migration ở môi trường dev / triển khai               |
| `npm run prisma:seed`                           | System categories (+ demo nếu `SEED_DEMO=true`)       |
| `npm run prisma:studio`                         | Prisma Studio                                         |
| `npm run feedback:export -w @smart-finance/api` | Xuất feedback AI đã khử định danh (có `--dry-run`)    |
| `npm run imports:purge -w @smart-finance/api`   | Dọn preview CSV cũ (có `--dry-run`, `--days N`)       |
| `npm run audit:policy`                          | Audit theo mức rủi ro + allowlist có thời hạn         |

Script AI (chạy trong `apps/ai-service`):

| Lệnh                                 | Ý nghĩa                                                |
| ------------------------------------ | ------------------------------------------------------ |
| `python scripts/generate_dataset.py` | Sinh lại dataset tổng hợp (tất định theo seed)         |
| `python scripts/validate_dataset.py` | Kiểm tra trùng/rò rỉ/độ phủ nhãn trước khi train       |
| `python scripts/evaluate_models.py`  | So sánh 3 phương pháp, chọn ngưỡng trên validation     |
| `python scripts/stability.py`        | Độ ổn định theo split (train+validation, nhiều seed)   |
| `python scripts/nested_cv.py`        | Nested CV trên train only (không đọc validation/test)  |
| `python scripts/train.py`            | Huấn luyện artifact phục vụ từ `models/selection.json` |

### Kiểm thử

```bash
npm run typecheck && npm run lint
npm test                       # API unit (40 suite / 541 test) + web unit (30 file / 222 test)
npm run test:e2e               # API e2e (16 suite / 188 test), cần database test đã migrate
npm run test:e2e -w @smart-finance/web   # Trình duyệt (Playwright, 16 file spec); tự tạo DB + server riêng
cd apps/ai-service && pytest   # AI service (33 test)
```

Số liệu test theo báo cáo Phase 7 (2026-10-31). Playwright cần PostgreSQL đang chạy và
`npx playwright install chromium` một lần. Suite tự tạo database `smart_finance_e2e`, chạy API
cổng 3100, web 5174 và AI stub 8011; không dùng database phát triển hay server dev đang chạy.
Screenshot/trace được giữ khi test fail. Bộ spec hiện phủ: xác thực, phân quyền, giao dịch,
ngân sách, mục tiêu, insights, cảnh báo, phân tích (tổng quan, danh mục/ngân sách, dự báo, sức
khỏe tài chính, trợ lý phân tích), trợ lý tiết kiệm, widget chat AI và responsive.

Xem chi tiết phạm vi, dữ liệu test và tiêu chí chấp nhận tại [docs/TEST_PLAN.md](docs/TEST_PLAN.md).

---

## 7. AI service

- Dữ liệu tổng hợp `synthetic-v2` chia **theo template group**: 992 train / 200 validation /
  200 test held-out / 440 paraphrase. Không có cụm mô tả nào xuất hiện ở hai split.
- Kiểm tra dữ liệu: `python apps/ai-service/scripts/validate_dataset.py` (trùng, rò rỉ group,
  độ phủ nhãn, sai type).
- Đánh giá 3 phương pháp: `python apps/ai-service/scripts/evaluate_models.py` — chọn `C` và
  ngưỡng trên **validation**, chấm test một lần, ghi confusion matrix PNG/JSON và metadata.
- Huấn luyện artifact phục vụ: `python apps/ai-service/scripts/train.py`
  (ghi `models/model.joblib`, `models/metrics.json`, đọc `models/selection.json`).
- Run đánh giá gần nhất: `20261029T202614Z`; artifact phục vụ `tfidf-char-lr-v2` (C = 2.0,
  threshold 0.50). FastAPI cung cấp `/classify`, `/classify/batch`, `/health`, `/model-info`.

Kết quả test held-out (200 dòng):

| Phương pháp                      |   Accuracy |   Macro F1 | Weighted F1 |
| -------------------------------- | ---------: | ---------: | ----------: |
| Keyword baseline                 |     0.3700 |     0.3202 |      0.3321 |
| **TF-IDF + Logistic Regression** | **0.7000** | **0.7151** |  **0.7005** |
| TF-IDF + calibrated LinearSVC    |     0.6800 |     0.6937 |      0.6781 |

- Ngưỡng **0.50**: validation coverage 38.5% (selective accuracy 80.5%); test coverage 47.0%
  (94/200, selective accuracy 83.0%); paraphrase coverage 62.7% (selective accuracy 97.5%).
- Calibration LR: ECE 0.1216 / Brier 0.2090 (validation); 0.2233 / 0.2510 (test) — confidence dùng
  để xếp hạng gợi ý tốt hơn là đọc như xác suất.
- Stability (train+validation, 5-fold, seed 42/7/2026): LR **accuracy** 0.5971 ± 0.0384; macro F1
  0.5844 ± 0.0305; weighted F1 0.5915 ± 0.0398. Đây là conditional variance vì validation đã tham
  gia chọn C/threshold.
- Nested CV chỉ trên train (5 outer × 3 inner): LR 0.5799 ± 0.0538 accuracy, SVC 0.5926 ± 0.0598.
  Bootstrap theo template group cho test LR accuracy [0.5449, 0.8450]; hiệu LR−SVC
  +0.0199 [−0.0250, +0.0750] nên **không kết luận LR vượt SVC**.
- Test split đã được quan sát trong các vòng trước; vẫn không dùng để chọn mô hình/ngưỡng nhưng
  không còn là holdout một lần. Artifact serving được giữ nguyên.
- Kết quả AI **chỉ là đề xuất**; giao dịch chỉ lưu danh mục sau khi người dùng xác nhận.
- Đây là số liệu trên dữ liệu tổng hợp, **không phải** ước lượng độ chính xác trên người dùng thật.

Chi tiết: [docs/AI_EVALUATION_REPORT.md](docs/AI_EVALUATION_REPORT.md),
[docs/AI_MODEL_CARD.md](docs/AI_MODEL_CARD.md),
[docs/AI_DATASET_GUIDELINES.md](docs/AI_DATASET_GUIDELINES.md).

### Feedback và quyền riêng tư

- Người dùng bật **Cho phép dùng phản hồi AI để nghiên cứu** trong Cài đặt (mặc định tắt).
- `npm run feedback:export -w @smart-finance/api -- --dry-run` xem trước; bỏ `--dry-run` để ghi
  `exports/ai-feedback-<timestamp>.jsonl` + metadata. File đã khử email/số điện thoại/số dài,
  không chứa `userId`, email hay `predictionId`.
- Người dùng có thể xóa prediction của chính mình (`DELETE /api/v1/ai/predictions/:id`).
- Không tự động train lại từ feedback; quy trình rà soát thủ công mô tả tại
  [docs/AI_FEEDBACK_PIPELINE.md](docs/AI_FEEDBACK_PIPELINE.md).

---

## 8. Định dạng CSV

Tải mẫu tại `GET /api/v1/imports/template.csv`. Cột:

```csv
account,type,amount,occurredAt,description,category,note,currency
"Tiền mặt",EXPENSE,65000,2026-10-25,Highlands Coffee,Ăn uống,,VND
```

- `type`: `INCOME` hoặc `EXPENSE` (chuyển khoản không nhập qua CSV).
- `occurredAt`: `YYYY-MM-DD` hoặc ISO datetime.
- `account` và `category` được khớp theo tên (không phân biệt hoa thường); dòng không khớp bị đánh dấu lỗi.
- Dòng trùng (cùng tài khoản, loại, số tiền, thời điểm, mô tả) bị bỏ qua khi commit.
- Xuất CSV: `GET /api/v1/exports/transactions.csv` (theo bộ lọc giao dịch).

---

## 9. Bảo mật

- Mật khẩu băm bằng bcrypt (cost 12); không log mật khẩu, token hay mô tả giao dịch.
- JWT trong cookie `HttpOnly`, `SameSite=Lax`; kiểm tra `Origin` cho các request ghi (CSRF);
  từ chối Content-Type lạ (`415`); CORS theo allowlist có `credentials`, không wildcard.
- Mọi truy vấn đều lọc theo `userId` lấy từ token — không tin `userId` từ client; bản ghi của
  người khác trả `404`.
- Validation whitelist + `forbidNonWhitelisted`, giới hạn kích thước body/upload (CSV tối đa
  2 MB / 5.000 dòng), helmet, rate limiting (toàn cục 120/phút; auth 5/phút; AI 10–30/phút;
  imports 10/phút; `429` kèm `Retry-After`).
- Envelope lỗi thống nhất, không lộ stack trace hay câu SQL; log JSON không ghi query string/body.
- nginx phục vụ SPA có security headers và CSP same-origin (`X-Content-Type-Options`,
  `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy`).
- CSV export escape công thức; file upload chỉ chấp nhận `.csv`.
- Phản hồi AI phân loại chỉ được xuất khi người dùng bật `allowAiResearch`; mô tả được khử
  email/số điện thoại/số dài, không xuất `userId`, email hay `predictionId`.
- Trợ lý LLM mặc định tắt; khi bật chỉ gửi số liệu tổng hợp/evidence, không gửi giao dịch, ghi
  chú, email hay token; nội dung người dùng nằm tách biệt trong khối JSON của user prompt (kiểm
  thử chống prompt injection); key đọc từ env, không bao giờ ghi log; UI hiển thị `disclosure`.
- Kiểm tra cấu hình fail-fast khi khởi động: production bắt buộc `COOKIE_SECURE=true` và
  `WEB_ORIGIN` tường minh; `LLM_PROVIDER=anthropic` bắt buộc có `LLM_API_KEY`; `AI_SERVICE_URL`
  và `LLM_BASE_URL` phải là URL hợp lệ.
- AI service không có xác thực riêng: chỉ nên chạy trong mạng nội bộ hoặc sau reverse proxy.
  Compose bind cổng 8000 vào `127.0.0.1`; không publish ra Internet khi triển khai thật.
- Cookie và JWT dùng chung TTL (`JWT_EXPIRES_IN`); logout xóa cookie và `/auth/me` trả 401. JWT đã
  phát hành vẫn hợp lệ tới `exp` (stateless) — cần denylist/refresh token nếu yêu cầu thu hồi ngay.
- Preview CSV cũ được dọn bằng `npm run imports:purge -w @smart-finance/api` (mặc định 30 ngày,
  `--dry-run` trước); biến `IMPORT_PREVIEW_RETENTION_DAYS` trong `.env.example`.
- Swagger được phục vụ ở mọi môi trường; nếu triển khai công khai, hạn chế `/api/docs` tại reverse proxy.

`npm audit` hiện 15 mục toàn cây, 3 mục trên đường production (2 moderate `react-router`, 1 high
`zod` đã allowlist có thời hạn đến 2027-04-30). Hai override tương thích đã hạ `js-yaml` và
`deepmerge-ts`; không nâng major. CI chạy `npm run audit:policy`: high/critical production chưa
allowlist sẽ fail, entry hết hạn cũng fail. Lý do và đường ảnh hưởng ghi tại
[docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md) và [docs/DECISIONS.md](docs/DECISIONS.md).

---

## 10. Tài liệu

| Tài liệu                                                                                           | Nội dung                                                          |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                                                       | Kiến trúc hệ thống, luồng request, AI gateway, triển khai         |
| [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md)                                                 | Mô hình dữ liệu và ràng buộc toàn vẹn                             |
| [docs/API_SPECIFICATION.md](docs/API_SPECIFICATION.md)                                             | Đặc tả API REST                                                   |
| [docs/DECISIONS.md](docs/DECISIONS.md)                                                             | Nhật ký quyết định kiến trúc (ADR-001 → ADR-030)                  |
| [docs/OPERATIONS.md](docs/OPERATIONS.md)                                                           | Runbook triển khai, backup/restore, sự cố, observability          |
| [docs/TEST_PLAN.md](docs/TEST_PLAN.md)                                                             | Phạm vi kiểm thử và tiêu chí chấp nhận                            |
| [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md)                                     | Trạng thái tính năng, kết quả kiểm chứng, hạn chế đã biết         |
| [docs/PHASE_6_BACKEND_DATA_CONSISTENCY_REPORT.md](docs/PHASE_6_BACKEND_DATA_CONSISTENCY_REPORT.md) | Báo cáo rà soát backend/dữ liệu (tiền tệ, phân trang, AI context) |
| [docs/PHASE_7_PRODUCTION_READINESS_REPORT.md](docs/PHASE_7_PRODUCTION_READINESS_REPORT.md)         | Báo cáo sẵn sàng production (Docker, bảo mật, CI/CD, vận hành)    |
| [docs/AI_MODEL_CARD.md](docs/AI_MODEL_CARD.md)                                                     | Model card của bộ phân loại giao dịch                             |
| [docs/AI_EVALUATION_REPORT.md](docs/AI_EVALUATION_REPORT.md)                                       | Báo cáo đánh giá AI và các bảng số liệu                           |
| [docs/AI_DATASET_GUIDELINES.md](docs/AI_DATASET_GUIDELINES.md)                                     | Quy tắc dataset tổng hợp và chống rò rỉ                           |
| [docs/AI_FEEDBACK_PIPELINE.md](docs/AI_FEEDBACK_PIPELINE.md)                                       | Pipeline thu thập/export feedback có đồng ý                       |
| [docs/SRS.md](docs/SRS.md) · [docs/USE_CASES.md](docs/USE_CASES.md)                                | Yêu cầu phần mềm và Use Cases                                     |
| [docs/PROJECT_CHARTER.md](docs/PROJECT_CHARTER.md)                                                 | Tổng quan đề tài và phạm vi                                       |
