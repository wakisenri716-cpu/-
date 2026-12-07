import { requireCompanyId, requireMember } from "@/lib/auth/session";
import { respond } from "@/lib/shifts/http";
import { getTaxReturn, saveTaxReturn } from "@/lib/taxReturn";
import { audit } from "@/lib/audit";

// 個人事業主の確定申告(所得税)の目安: ?year=YYYY
export async function GET(request: Request) {
  const companyId = await requireCompanyId();
  return respond(() => getTaxReturn(companyId, new URL(request.url).searchParams.get("year") ?? undefined));
}

// { year, inputs } 入力を残して計算し直す
export async function PUT(request: Request) {
  const companyId = await requireCompanyId();
  const user = await requireMember();
  const body = (await request.json().catch(() => ({}))) ?? {};
  return respond(async () => {
    const r = await saveTaxReturn({ companyId, role: user.role }, body);
    await audit("確定申告の入力を保存", `${r.year}年`);
    return r;
  });
}
