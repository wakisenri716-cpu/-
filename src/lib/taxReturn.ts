import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { UserError } from "@/lib/errors";
import { jstDateKey } from "@/lib/jst";
import { getIncomeStatement } from "@/lib/accounting/incomeStatement";
import { ensureChartOfAccounts } from "@/lib/accounting/accounts";
import { basicDeduction, employmentIncome, incomeTaxOn } from "@/lib/payroll/yearEndTax";
import { lifeDeduction } from "@/lib/yearEndForms";

// 個人事業主の確定申告(所得税)の目安: 帳簿の1月〜12月の売上・経費から事業所得を出し、
// 青色申告特別控除・ほかの所得・所得控除を入れると、課税所得・所得税(復興特別所得税を含む)・納める額(還付)を計算する。
// 計算は令和7年分の改正(基礎控除・給与所得控除・扶養の所得の上限58万円)に合わせた目安。申告書は国税庁の作成コーナーかe-Taxで作る。

export const FILING = {
  BLUE65: { label: "青色申告(65万円控除・e-Taxで提出)", deduction: 650_000 },
  BLUE55: { label: "青色申告(55万円控除・紙で提出)", deduction: 550_000 },
  BLUE10: { label: "青色申告(10万円控除・簡易な帳簿)", deduction: 100_000 },
  WHITE: { label: "白色申告", deduction: 0 },
} as const;
export type Filing = keyof typeof FILING;

export type TaxInputs = {
  filing: Filing;
  // ほかの所得
  salary: number; // 給与の収入金額(源泉徴収票の支払金額)
  salaryWithheld: number; // 給与の源泉徴収税額
  misc: number; // 雑所得(副業・原稿料などの収入から経費を引いた額)
  businessWithheld: number; // 事業の報酬から源泉徴収された税額(支払調書など)
  prepaidTax: number; // 予定納税額(第1期・第2期)
  // 所得控除
  socialInsurance: number; // 国民年金・国民健康保険など(給与から引かれた分も入れる)
  smallBusiness: number; // iDeCo・小規模企業共済
  lifeGeneral: number; // 生命保険料(新制度・払った額)
  lifeMedical: number;
  lifePension: number;
  earthquake: number; // 地震保険料(払った額)
  medicalPaid: number; // 医療費(払った額)
  medicalReimbursed: number; // 保険などで補てんされた額
  donation: number; // ふるさと納税などの寄附金
  spouse: "none" | "general" | "elderly" | "custom";
  spouseAmount: number; // 配偶者特別控除などの額(custom のとき)
  dependentsGeneral: number;
  dependentsSpecific: number;
  dependentsElderly: number;
  dependentsElderlyLiving: number;
  otherDeductions: number; // 障害者・寡婦・ひとり親・勤労学生などの控除の合計
  // 税額控除
  housingLoan: number; // 住宅借入金等特別控除の額
  // 帳簿の数字を直したいとき(帳簿に入っていない売上・経費)
  extraRevenue: number;
  extraExpense: number;
  homeShareNote: string; // 家事按分などのメモ
};

export const EMPTY: TaxInputs = {
  filing: "BLUE65",
  salary: 0,
  salaryWithheld: 0,
  misc: 0,
  businessWithheld: 0,
  prepaidTax: 0,
  socialInsurance: 0,
  smallBusiness: 0,
  lifeGeneral: 0,
  lifeMedical: 0,
  lifePension: 0,
  earthquake: 0,
  medicalPaid: 0,
  medicalReimbursed: 0,
  donation: 0,
  spouse: "none",
  spouseAmount: 0,
  dependentsGeneral: 0,
  dependentsSpecific: 0,
  dependentsElderly: 0,
  dependentsElderlyLiving: 0,
  otherDeductions: 0,
  housingLoan: 0,
  extraRevenue: 0,
  extraExpense: 0,
  homeShareNote: "",
};

const COUNTS = new Set(["dependentsGeneral", "dependentsSpecific", "dependentsElderly", "dependentsElderlyLiving"]);

export function normalizeTaxInputs(raw: unknown): TaxInputs {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: TaxInputs = { ...EMPTY };
  for (const key of Object.keys(EMPTY) as (keyof TaxInputs)[]) {
    if (key === "filing") {
      out.filing = typeof r.filing === "string" && r.filing in FILING ? (r.filing as Filing) : "BLUE65";
    } else if (key === "spouse") {
      out.spouse = ["none", "general", "elderly", "custom"].includes(String(r.spouse)) ? (r.spouse as TaxInputs["spouse"]) : "none";
    } else if (key === "homeShareNote") {
      out.homeShareNote = String(r.homeShareNote ?? "").trim().slice(0, 300);
    } else {
      const n = Number(String(r[key] ?? "0").normalize("NFKC").replace(/[,円\s]/g, "") || 0);
      const max = COUNTS.has(key) ? 20 : 1_000_000_000;
      (out[key] as number) = Number.isFinite(n) ? Math.min(max, Math.max(0, Math.floor(n))) : 0;
    }
  }
  return out;
}

// 青色申告決算書・収支内訳書の経費の欄(帳簿の科目名 → 決算書の欄)
const FORM_LINES: [string, string[]][] = [
  ["売上原価(仕入)", ["売上原価"]],
  ["租税公課", ["租税公課"]],
  ["荷造運賃", ["荷造運賃"]],
  ["水道光熱費", ["水道光熱費"]],
  ["旅費交通費", ["旅費交通費"]],
  ["通信費", ["通信費"]],
  ["広告宣伝費", ["広告宣伝費"]],
  ["接待交際費", ["接待交際費"]],
  ["損害保険料", ["保険料"]],
  ["修繕費", ["修繕費"]],
  ["消耗品費", ["消耗品費"]],
  ["減価償却費", ["減価償却費"]],
  ["福利厚生費", ["福利厚生費", "法定福利費"]],
  ["給料賃金", ["給料手当", "賞与"]],
  ["外注工賃", ["外注費"]],
  ["利子割引料", ["支払利息"]],
  ["地代家賃", ["地代家賃"]],
  ["貸倒金", ["貸倒損失"]],
];
// 決算書にない科目は「雑費」にまとめる(法人税等は個人の経費にならないので除く)
const NOT_EXPENSE = ["法人税等"];

export function businessFromBooks(revenueRows: { account: { name: string }; balance: number }[], expenseRows: { account: { name: string }; balance: number }[], extraRevenue: number, extraExpense: number) {
  const revenue = revenueRows.reduce((s, r) => s + r.balance, 0) + extraRevenue;
  const lines = new Map<string, number>();
  const excluded: { name: string; amount: number }[] = [];
  for (const r of expenseRows) {
    if (NOT_EXPENSE.includes(r.account.name)) {
      excluded.push({ name: r.account.name, amount: r.balance });
      continue;
    }
    const line = FORM_LINES.find(([, names]) => names.includes(r.account.name))?.[0] ?? "雑費";
    lines.set(line, (lines.get(line) ?? 0) + r.balance);
  }
  if (extraExpense) lines.set("雑費", (lines.get("雑費") ?? 0) + extraExpense);
  const order = [...FORM_LINES.map(([l]) => l), "雑費"];
  const expenseLines = order.filter((l) => lines.get(l)).map((l) => ({ line: l, amount: lines.get(l)! }));
  const expenses = expenseLines.reduce((s, l) => s + l.amount, 0);
  return { revenue, expenseLines, expenses, excluded, beforeBlue: revenue - expenses };
}

export function calcTaxReturn(business: { beforeBlue: number }, inp: TaxInputs, year: number) {
  // 青色申告特別控除は、控除前の所得までしか引けない
  const blue = Math.min(FILING[inp.filing].deduction, Math.max(0, business.beforeBlue));
  const businessIncome = business.beforeBlue - blue;
  const salaryIncome = employmentIncome(inp.salary);
  // 事業の赤字は給与などと差し引きできる(損益通算)。雑所得の赤字はできない
  const totalIncome = Math.max(0, businessIncome + salaryIncome + inp.misc);
  const life = Math.min(120_000, lifeDeduction(inp.lifeGeneral) + lifeDeduction(inp.lifeMedical) + lifeDeduction(inp.lifePension));
  const earthquake = Math.min(50_000, inp.earthquake);
  const medical = Math.min(2_000_000, Math.max(0, inp.medicalPaid - inp.medicalReimbursed - Math.min(100_000, Math.floor(totalIncome * 0.05))));
  const donation = Math.max(0, Math.min(inp.donation, Math.floor(totalIncome * 0.4)) - 2000);
  const spouse = inp.spouse === "general" ? 380_000 : inp.spouse === "elderly" ? 480_000 : inp.spouse === "custom" ? inp.spouseAmount : 0;
  const dependents = inp.dependentsGeneral * 380_000 + inp.dependentsSpecific * 630_000 + inp.dependentsElderly * 480_000 + inp.dependentsElderlyLiving * 580_000;
  const basic = basicDeduction(totalIncome, year);
  const deductionItems = [
    { label: "社会保険料控除", amount: inp.socialInsurance },
    { label: "小規模企業共済等掛金控除", amount: inp.smallBusiness },
    { label: "生命保険料控除", amount: life },
    { label: "地震保険料控除", amount: earthquake },
    { label: "医療費控除", amount: medical },
    { label: "寄附金控除", amount: donation },
    { label: "配偶者控除・配偶者特別控除", amount: spouse },
    { label: "扶養控除", amount: dependents },
    { label: "障害者・ひとり親などの控除", amount: inp.otherDeductions },
    { label: "基礎控除", amount: basic },
  ];
  const deductions = deductionItems.reduce((s, d) => s + d.amount, 0);
  const taxable = Math.max(0, Math.floor((totalIncome - deductions) / 1000) * 1000);
  const incomeTax = incomeTaxOn(taxable);
  const housing = Math.min(incomeTax, inp.housingLoan);
  const baseTax = incomeTax - housing; // 基準所得税額
  const reconstruction = Math.floor(baseTax * 0.021); // 復興特別所得税
  const totalTax = baseTax + reconstruction;
  const withheld = inp.salaryWithheld + inp.businessWithheld;
  const afterWithheld = totalTax - withheld;
  // 申告納税額: 納める額は100円未満を切り捨て、還付はそのまま
  const filedTax = afterWithheld > 0 ? Math.floor(afterWithheld / 100) * 100 : afterWithheld;
  const due = filedTax - inp.prepaidTax; // プラスなら3月に納める、マイナスなら還付
  return { blue, businessIncome, salaryIncome, misc: inp.misc, totalIncome, deductionItems: deductionItems.filter((d) => d.amount), deductions, taxable, incomeTax, housing, baseTax, reconstruction, totalTax, withheld, filedTax, prepaid: inp.prepaidTax, due };
}

// 用意する書類・気をつけること(入力に合わせて)
export function checklist(inp: TaxInputs, business: { revenue: number; beforeBlue: number }, year: number) {
  const next = year + 1;
  const items: { text: string; tone: "info" | "warn" }[] = [
    { text: `提出と納付の期限は ${next}年3月15日です(土日なら次の平日)。口座振替なら引き落としは4月ごろです。`, tone: "info" },
    { text: "国税庁の「確定申告書等作成コーナー」かe-Taxで、この画面の数字を見ながら入れると作れます。マイナンバーカードがあればスマホからも出せます。", tone: "info" },
  ];
  if (inp.filing === "BLUE65") items.push({ text: "65万円の控除は、複式簿記の帳簿と、e-Taxでの提出(または電子帳簿保存)が条件です。紙で出すと55万円になります。", tone: "warn" });
  if (inp.filing.startsWith("BLUE")) items.push({ text: "青色申告には、その年の3月15日まで(開業した年は開業から2か月以内)に「青色申告承認申請書」を出してあることが必要です。", tone: "warn" });
  if (inp.filing === "WHITE") items.push({ text: "白色申告では「収支内訳書」を付けます。青色申告にすると最大65万円の控除が受けられます。", tone: "info" });
  if (inp.salary) items.push({ text: "勤め先の源泉徴収票(給与の支払金額・源泉徴収税額・社会保険料)を用意してください。", tone: "info" });
  if (inp.businessWithheld) items.push({ text: "報酬から源泉徴収された分は、支払調書か請求書・入金の記録で確かめてください。", tone: "info" });
  if (inp.socialInsurance) items.push({ text: "国民年金の控除証明書(11月ごろに届く)を用意してください。国民健康保険料は納付額のわかるもの(通知書など)で。", tone: "info" });
  if (inp.lifeGeneral + inp.lifeMedical + inp.lifePension + inp.earthquake) items.push({ text: "生命保険・地震保険の控除証明書を用意してください。生命保険は新制度として計算しています(旧制度の契約があれば控除額が変わります)。", tone: "info" });
  if (inp.smallBusiness) items.push({ text: "iDeCo・小規模企業共済の掛金払込証明書を用意してください。", tone: "info" });
  if (inp.medicalPaid) items.push({ text: "医療費は「医療費控除の明細書」に書きます(領収書は5年間保存)。", tone: "info" });
  if (inp.donation) items.push({ text: "ふるさと納税などの寄附は、受領証明書か寄附金控除に関する証明書が必要です。確定申告をするとワンストップ特例は使えないので、すべての寄附を入れてください。", tone: "warn" });
  if (inp.housingLoan) items.push({ text: "住宅ローン控除は、1年目は確定申告が必要です(登記事項証明書・売買契約書・年末残高証明書など)。", tone: "info" });
  if (inp.homeShareNote) items.push({ text: `家事按分: ${inp.homeShareNote}(按分した経費だけを帳簿に入れてください)`, tone: "info" });
  if (business.revenue > 10_000_000) items.push({ text: "売上が1,000万円を超えています。2年後の年から消費税の申告・納税が必要になります(インボイスの登録をしていれば、今年から必要です)。", tone: "warn" });
  items.push({ text: "インボイス(適格請求書発行事業者)の登録をしている人は、消費税の申告(期限は3月31日)も必要です。", tone: "info" });
  if (business.beforeBlue < 0 && inp.filing.startsWith("BLUE")) items.push({ text: "事業が赤字です。青色申告なら、損失を翌年から3年間くり越せます(申告書第四表)。", tone: "info" });
  items.push({ text: "住民税・個人事業税は、確定申告をすれば別に申告しなくてかまいません(あとで市区町村・都道府県から通知が届きます)。", tone: "info" });
  return items;
}

const canManage = (role: string) => role === "ADMIN" || role === "ACCOUNTANT";

export async function getTaxReturn(companyId: string, yearValue?: unknown) {
  const thisYear = Number(jstDateKey(new Date()).slice(0, 4));
  const year = yearValue === undefined || yearValue === null || yearValue === "" ? thisYear : Number(yearValue);
  if (!Number.isInteger(year) || year < 2020 || year > thisYear) throw new UserError("年を正しく選んでください");
  await ensureChartOfAccounts(companyId);
  const [row, statement] = await Promise.all([
    prisma.personalTaxReturn.findUnique({ where: { companyId_year: { companyId, year } } }),
    getIncomeStatement(companyId, { gte: new Date(`${year}-01-01T00:00:00Z`), lt: new Date(`${year + 1}-01-01T00:00:00Z`) }),
  ]);
  const inputs = normalizeTaxInputs(row?.inputs ?? {});
  const business = businessFromBooks(statement.revenueRows, statement.expenseRows, inputs.extraRevenue, inputs.extraExpense);
  return {
    year,
    years: Array.from({ length: Math.min(5, thisYear - 2019) }, (_, i) => thisYear - i),
    inputs,
    savedAt: row?.updatedAt ?? null,
    revenueRows: statement.revenueRows.map((r) => ({ name: r.account.name, amount: r.balance })),
    business,
    result: calcTaxReturn(business, inputs, year),
    checklist: checklist(inputs, business, year),
  };
}

export async function saveTaxReturn(me: { companyId: string; role: string }, raw: Record<string, unknown>) {
  if (!canManage(me.role)) throw new UserError("確定申告は管理者・経理担当が入力します");
  const year = Number(raw.year);
  const thisYear = Number(jstDateKey(new Date()).slice(0, 4));
  if (!Number.isInteger(year) || year < 2020 || year > thisYear) throw new UserError("年を正しく選んでください");
  const inputs = normalizeTaxInputs(raw.inputs);
  await prisma.personalTaxReturn.upsert({
    where: { companyId_year: { companyId: me.companyId, year } },
    create: { companyId: me.companyId, year, inputs: inputs as unknown as Prisma.InputJsonValue },
    update: { inputs: inputs as unknown as Prisma.InputJsonValue },
  });
  return getTaxReturn(me.companyId, year);
}
