import { requireCompanyId } from "@/lib/auth/session";
import { getTaxReturn } from "@/lib/taxReturn";
import TaxReturnView from "./TaxReturnView";

export const dynamic = "force-dynamic";

export default async function TaxReturnPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const companyId = await requireCompanyId();
  const { year } = await searchParams;
  let data;
  try {
    data = await getTaxReturn(companyId, year);
  } catch {
    data = await getTaxReturn(companyId);
  }
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">確定申告(個人事業主)</h1>
        <p className="mt-1 text-sm text-slate-600">
          帳簿の1月〜12月の売上・経費から事業所得を出し、給与などのほかの所得と、社会保険料・生命保険料・医療費・ふるさと納税などの控除を入れると、所得税(復興特別所得税を含む)と、3月に納める額(または還付される額)の目安を計算します。申告書そのものは、国税庁の「確定申告書等作成コーナー」かe-Taxで、この画面の数字を見ながら作ってください。
        </p>
      </div>
      <TaxReturnView initial={JSON.parse(JSON.stringify(data))} />
    </div>
  );
}
