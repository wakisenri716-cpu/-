"use client";

import Link from "next/link";
import { useState } from "react";

type Inputs = Record<string, string | number>;
type Result = {
  blue: number;
  businessIncome: number;
  salaryIncome: number;
  misc: number;
  totalIncome: number;
  deductionItems: { label: string; amount: number }[];
  deductions: number;
  taxable: number;
  incomeTax: number;
  housing: number;
  baseTax: number;
  reconstruction: number;
  totalTax: number;
  withheld: number;
  filedTax: number;
  prepaid: number;
  due: number;
};
type Data = {
  year: number;
  years: number[];
  inputs: Inputs;
  savedAt: string | null;
  revenueRows: { name: string; amount: number }[];
  business: { revenue: number; expenseLines: { line: string; amount: number }[]; expenses: number; excluded: { name: string; amount: number }[]; beforeBlue: number };
  result: Result;
  checklist: { text: string; tone: "info" | "warn" }[];
};

const FILING: Record<string, string> = { BLUE65: "青色申告(65万円控除・e-Taxで提出)", BLUE55: "青色申告(55万円控除・紙で提出)", BLUE10: "青色申告(10万円控除・簡易な帳簿)", WHITE: "白色申告" };
const yen = (n: number) => `${n < 0 ? "-" : ""}${Math.abs(n).toLocaleString("ja-JP")}円`;
const box = "w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-right text-sm";

// 円の入力欄(見出し・説明つき)
function Yen({ label, hint, name, inputs, set }: { label: string; hint?: string; name: string; inputs: Inputs; set: (k: string, v: string) => void }) {
  return (
    <label className="block text-sm">
      <span className="text-slate-700">{label}</span>
      {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      <span className="mt-1 flex items-center gap-1">
        <input inputMode="numeric" value={Number(inputs[name]) ? Number(inputs[name]).toLocaleString("ja-JP") : ""} onChange={(e) => set(name, e.target.value.replace(/[^\d]/g, ""))} placeholder="0" className={box} />
        <span className="text-xs text-slate-500">円</span>
      </span>
    </label>
  );
}

function Count({ label, name, inputs, set }: { label: string; name: string; inputs: Inputs; set: (k: string, v: string) => void }) {
  return (
    <label className="block text-sm">
      <span className="text-slate-700">{label}</span>
      <span className="mt-1 flex items-center gap-1">
        <input inputMode="numeric" value={Number(inputs[name]) || ""} onChange={(e) => set(name, e.target.value.replace(/[^\d]/g, "").slice(0, 2))} placeholder="0" className={box} />
        <span className="text-xs text-slate-500">人</span>
      </span>
    </label>
  );
}

function Section({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div>
        <h2 className="font-semibold">{title}</h2>
        {note && <p className="mt-0.5 text-xs text-slate-500">{note}</p>}
      </div>
      {children}
    </section>
  );
}

function Row({ label, value, strong, sub }: { label: string; value: number; strong?: boolean; sub?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-1 ${strong ? "border-t border-slate-200 pt-2 font-semibold" : ""} ${sub ? "pl-3 text-slate-600" : ""}`}>
      <span>{label}</span>
      <span className="tabular-nums">{yen(value)}</span>
    </div>
  );
}

export default function TaxReturnView({ initial }: { initial: Data }) {
  const [data, setData] = useState(initial);
  const [inputs, setInputs] = useState<Inputs>(initial.inputs);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: string, v: string) => {
    setInputs({ ...inputs, [k]: v });
    setDirty(true);
  };
  async function save() {
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/tax-return", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ year: data.year, inputs }) });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: json.error ?? "保存できませんでした" });
    setData(json);
    setInputs(json.inputs);
    setDirty(false);
    setMsg({ ok: true, text: "保存して計算し直しました" });
  }
  async function changeYear(year: string) {
    const res = await fetch(`/api/tax-return?year=${year}`);
    const json = await res.json().catch(() => null);
    if (!res.ok || !json) return setMsg({ ok: false, text: json?.error ?? "読み込めませんでした" });
    setData(json);
    setInputs(json.inputs);
    setDirty(false);
    setMsg(null);
  }
  const r = data.result;
  const b = data.business;
  const p = { inputs, set };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            年
            <select value={data.year} onChange={(e) => changeYear(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1.5">
              {data.years.map((y) => (
                <option key={y} value={y}>
                  {y}年分
                </option>
              ))}
            </select>
          </label>
          <select aria-label="申告の種類" value={String(inputs.filing)} onChange={(e) => set("filing", e.target.value)} className="rounded-md border border-slate-300 px-2 py-1.5">
            {Object.entries(FILING).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>

        <Section title="1. 事業の売上と経費(帳簿から)" note={`${data.year}年1月1日〜12月31日の仕訳から集計しています。帳簿に入っていない分は下の欄で足せます。`}>
          <div className="text-sm">
            <Row label="売上(収入)金額" value={b.revenue} />
            {data.revenueRows.map((x) => (
              <Row key={x.name} label={x.name} value={x.amount} sub />
            ))}
            {Number(data.inputs.extraRevenue) > 0 && <Row label="帳簿にない売上" value={Number(data.inputs.extraRevenue)} sub />}
            <Row label="必要経費" value={b.expenses} />
            {b.expenseLines.map((x) => (
              <Row key={x.line} label={x.line} value={x.amount} sub />
            ))}
            <Row label="青色申告特別控除前の所得" value={b.beforeBlue} strong />
          </div>
          {!!b.excluded.length && <p className="text-xs text-amber-800">個人の経費にならないため除いた科目: {b.excluded.map((x) => `${x.name} ${yen(x.amount)}`).join("、")}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Yen label="帳簿にない売上" hint="現金でもらった分など" name="extraRevenue" {...p} />
            <Yen label="帳簿にない経費" hint="雑費に足します" name="extraExpense" {...p} />
          </div>
          <label className="block text-sm">
            <span className="text-slate-700">家事按分のメモ(なくてもかまいません)</span>
            <input value={String(inputs.homeShareNote ?? "")} onChange={(e) => set("homeShareNote", e.target.value)} placeholder="例: 家賃・電気代の30%を事業用に" className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
          </label>
          <p className="text-xs text-slate-500">
            経費の入力は <Link href="/journal" className="underline">仕訳帳</Link>・<Link href="/journal/import" className="underline">仕訳のCSV取込</Link>・<Link href="/expenses" className="underline">経費精算</Link> から。私用のお金やカードで払った経費は「事業主借」、事業のお金を私用に使ったときは「事業主貸」の科目を使えます。
          </p>
        </Section>

        <Section title="2. ほかの所得と、引かれている税金">
          <div className="grid gap-3 sm:grid-cols-2">
            <Yen label="給与の収入金額" hint="勤め先の源泉徴収票の「支払金額」" name="salary" {...p} />
            <Yen label="給与の源泉徴収税額" hint="源泉徴収票の「源泉徴収税額」" name="salaryWithheld" {...p} />
            <Yen label="雑所得(副業など)" hint="収入から経費を引いた額" name="misc" {...p} />
            <Yen label="報酬から源泉徴収された税額" hint="支払調書・請求書の源泉徴収分" name="businessWithheld" {...p} />
            <Yen label="予定納税額" hint="7月・11月に納めた分の合計" name="prepaidTax" {...p} />
          </div>
        </Section>

        <Section title="3. 所得控除" note="控除証明書や領収書に書いてある、今年払った額を入れてください。">
          <div className="grid gap-3 sm:grid-cols-2">
            <Yen label="社会保険料" hint="国民年金・国民健康保険(給与から引かれた分も)" name="socialInsurance" {...p} />
            <Yen label="iDeCo・小規模企業共済" name="smallBusiness" {...p} />
            <Yen label="生命保険料(一般)" name="lifeGeneral" {...p} />
            <Yen label="介護医療保険料" name="lifeMedical" {...p} />
            <Yen label="個人年金保険料" name="lifePension" {...p} />
            <Yen label="地震保険料" name="earthquake" {...p} />
            <Yen label="医療費(払った額)" hint="家族の分も合わせて" name="medicalPaid" {...p} />
            <Yen label="保険などで戻ってきた医療費" name="medicalReimbursed" {...p} />
            <Yen label="ふるさと納税などの寄附" hint="全部の寄附の合計" name="donation" {...p} />
            <Yen label="障害者・ひとり親などの控除" hint="当てはまる控除の額の合計" name="otherDeductions" {...p} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="text-slate-700">配偶者</span>
              <select value={String(inputs.spouse)} onChange={(e) => set("spouse", e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm">
                <option value="none">控除なし</option>
                <option value="general">配偶者控除(38万円)</option>
                <option value="elderly">配偶者控除・70歳以上(48万円)</option>
                <option value="custom">配偶者特別控除など(金額を入れる)</option>
              </select>
            </label>
            {inputs.spouse === "custom" && <Yen label="配偶者特別控除の額" name="spouseAmount" {...p} />}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Count label="扶養(16歳以上)" name="dependentsGeneral" {...p} />
            <Count label="特定(19〜22歳)" name="dependentsSpecific" {...p} />
            <Count label="老人(70歳以上)" name="dependentsElderly" {...p} />
            <Count label="同居老親等" name="dependentsElderlyLiving" {...p} />
          </div>
          <p className="text-xs text-slate-500">扶養できるのは、今年の所得が58万円以下の家族です。16歳未満の子は所得税の控除はありません。本人の所得が多いと、配偶者控除の額は減ります。</p>
        </Section>

        <Section title="4. 税額控除">
          <div className="grid gap-3 sm:grid-cols-2">
            <Yen label="住宅ローン控除の額" hint="2年目からは年末残高証明書などから計算した額" name="housingLoan" {...p} />
          </div>
        </Section>
      </div>

      <div className="space-y-5 lg:sticky lg:top-4 lg:self-start">
        <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm">
          <h2 className="font-semibold">{data.year}年分の計算(目安)</h2>
          <Row label="事業所得" value={r.businessIncome} />
          {r.blue > 0 && <Row label="青色申告特別控除(引いた額)" value={-r.blue} sub />}
          {r.salaryIncome > 0 && <Row label="給与所得" value={r.salaryIncome} />}
          {r.misc > 0 && <Row label="雑所得" value={r.misc} />}
          <Row label="合計所得金額" value={r.totalIncome} strong />
          {r.deductionItems.map((d) => (
            <Row key={d.label} label={d.label} value={d.amount} sub />
          ))}
          <Row label="所得控除の合計" value={r.deductions} strong />
          <Row label="課税される所得金額" value={r.taxable} strong />
          <Row label="所得税" value={r.incomeTax} />
          {r.housing > 0 && <Row label="住宅ローン控除" value={-r.housing} sub />}
          <Row label="復興特別所得税" value={r.reconstruction} />
          {r.withheld > 0 && <Row label="源泉徴収税額" value={-r.withheld} sub />}
          {r.prepaid > 0 && <Row label="予定納税額" value={-r.prepaid} sub />}
          <div className={`mt-2 rounded-lg p-3 text-center ${r.due > 0 ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"}`}>
            <div className="text-xs">{r.due > 0 ? "3月15日までに納める額" : r.due < 0 ? "還付される額" : "納める額"}</div>
            <div className="text-2xl font-semibold tabular-nums">{yen(Math.abs(r.due))}</div>
          </div>
          <button onClick={save} disabled={busy} className="mt-2 w-full rounded-md bg-vermilion-600 px-4 py-2 font-medium text-white hover:bg-vermilion-700 disabled:opacity-50">
            {busy ? "計算しています…" : "保存して計算し直す"}
          </button>
          {dirty && <p className="text-center text-xs text-amber-700">入力を変えました。保存すると計算に入ります。</p>}
          {msg && <p className={`rounded-md px-3 py-2 text-xs ${msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800"}`}>{msg.text}</p>}
          <p className="text-xs text-slate-500">令和7年分の改正(基礎控除・給与所得控除)に合わせた目安です。住民税・個人事業税は含みません。</p>
        </section>

        <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm">
          <h2 className="font-semibold">用意するもの・気をつけること</h2>
          <ul className="space-y-1.5">
            {data.checklist.map((c, i) => (
              <li key={i} className={`rounded-md px-2 py-1.5 text-xs leading-relaxed ${c.tone === "warn" ? "bg-amber-50 text-amber-900" : "bg-slate-50 text-slate-700"}`}>
                {c.text}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
