import { useEffect, useMemo, useState } from "react";

type SourceKind = "form16" | "ais" | "tis" | "payslip";
type AuditStatus = "pass" | "warning" | "missing" | "info";
type Tab = "overview" | "salary" | "tds" | "deductions" | "income" | "tax" | "documents";
type MonthRow = { month: string; payslip?: number; ais?: number; payslipTds?: number; aisTds?: number };
type Category = { key: string; label: string; ais?: number; tis?: number };
type Finding = { status: AuditStatus; section: string; title: string; detail: string };
type Form16 = {
  partASalary?: number; partATds?: number;
  salary17_1?: number; perquisites17_2?: number; profits17_3?: number; grossSalary?: number;
  otherEmployerSalary?: number; exemptions10?: number; currentEmployerSalary?: number;
  standardDeduction?: number; entertainmentAllowance?: number; professionalTax?: number;
  section16Total?: number; salaryIncome?: number; houseProperty?: number; otherSources?: number;
  otherIncomeTotal?: number; grossTotalIncome?: number;
  deduction80C?: number; deduction80CCC?: number; deduction80CCD1?: number;
  deduction80CGroup?: number; deduction80CCD1B?: number; deduction80CCD2?: number;
  deduction80D?: number; deduction80E?: number; deduction80CCHEmployee?: number;
  deduction80CCHGovernment?: number; deduction80G?: number; deduction80TTA?: number;
  otherVIA?: number; chapterVIA?: number; taxableIncome?: number; taxOnIncome?: number;
  rebate87A?: number; surcharge?: number; cess?: number; taxPayable?: number;
  relief89?: number; form12BaaTds?: number; form12BaaTcs?: number; netTaxPayable?: number;
};
type AuditResult = {
  documents: Record<SourceKind, string[]>;
  form16: Form16;
  aisSalary?: number; tisSalary?: number; aisTds?: number; payslipSalary?: number; payslipTds?: number;
  categories: Category[]; monthly: MonthRow[]; findings: Finding[]; errors: string[];
};

const months = ["Apr 2025","May 2025","Jun 2025","Jul 2025","Aug 2025","Sep 2025","Oct 2025","Nov 2025","Dec 2025","Jan 2026","Feb 2026","Mar 2026"];
const categoryDefs = [
  ["dividend", "Dividend", /Dividend/i],
  ["savingsInterest", "Savings account interest", /Interest from savings|Savings account interest/i],
  ["depositInterest", "Deposit interest", /Interest from deposit|Interest on deposits|Term deposit interest/i],
  ["otherInterest", "Other interest", /Interest from others|Other interest/i],
  ["securitiesSale", "Sale of securities / mutual funds", /Sale of securities|Sale of units|Mutual fund|Equity share/i],
  ["securitiesPurchase", "Purchase of securities / mutual funds", /Purchase of securities|Purchase of units/i],
  ["rent", "Rent received", /Rent received|Rent on property/i],
  ["foreignRemittance", "Foreign remittance", /Foreign remittance|LRS|Remittance/i],
] as const;

const money = (value?: number) => value == null ? "Not found" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);
const amount = (value?: string) => value ? Number(value.replaceAll(",", "")) : undefined;
const first = (text: string, patterns: RegExp[]) => {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return amount(match[1]);
  }
  return undefined;
};
const close = (a?: number, b?: number, tolerance = 1) => a != null && b != null && Math.abs(a - b) <= tolerance;
const sum = (values: (number | undefined)[]) => {
  const found = values.filter((value): value is number => value != null);
  return found.length ? found.reduce((total, value) => total + value, 0) : undefined;
};
const mode = (values: (number | undefined)[]) => {
  const found = values.filter((value): value is number => value != null).map(Math.round);
  if (!found.length) return undefined;
  return found.sort((a, b) => found.filter(value => value === a).length - found.filter(value => value === b).length).at(-1);
};
const statusLabel: Record<AuditStatus, string> = { pass: "Matched", warning: "Review", missing: "Not found", info: "Information" };

async function pdfText(file: File, password: string) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = `${import.meta.env.BASE_URL}pdf.worker.min.mjs`;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), password: password || undefined });
  const pdf = await task.promise;
  const pages: string[] = [];
  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
    const content = await (await pdf.getPage(pageNo)).getTextContent();
    const rows = new Map<number, { x: number; text: string }[]>();
    for (const item of content.items as any[]) {
      if (!item.str?.trim() || !item.transform) continue;
      const y = Math.round(item.transform[5] * 2) / 2;
      const row = rows.get(y) || [];
      row.push({ x: item.transform[4], text: item.str.trim() });
      rows.set(y, row);
    }
    pages.push(Array.from(rows.entries())
      .sort(([left], [right]) => right - left)
      .map(([, row]) => row.sort((left, right) => left.x - right.x).map(item => item.text).join(" "))
      .join("\n"));
  }
  return pages.join("\n");
}

function formValue(text: string, label: string, marker: string) {
  void label;
  const match = text.match(new RegExp(`^${marker}\\s+((?:-?[\\d,]+(?:\\.\\d{2})?[ \\t]*){1,3})`, "im"));
  if (!match) return undefined;
  const values = match[1].match(/-?[\d,]+(?:\.\d{2})?/g);
  return values?.length ? amount(values.at(-1)) : undefined;
}

export function parseForm16(text: string): Form16 {
  const partBIndex = text.search(/FORM\s+NO\.\s*16\s+PART\s+B/i);
  const partA = partBIndex >= 0 ? text.slice(0, partBIndex) : text;
  const partB = partBIndex >= 0 ? text.slice(partBIndex) : text;
  const f: Form16 = {};
  f.partASalary = first(partA, [/Total\s+\(Rs\.\)\s+([\d,]+(?:\.\d{2})?)\s+[\d,]+(?:\.\d{2})?\s+[\d,]+(?:\.\d{2})?/i]);
  f.partATds = first(partA, [/Total\s+\(Rs\.\)\s+[\d,]+(?:\.\d{2})?\s+([\d,]+(?:\.\d{2})?)/i]);
  f.salary17_1 = first(partB, [/Salary\s+as\s+per\s+provisions\s+contained\s+in\s+section\s+17\s*\(\s*1\s*\)\D{0,30}([\d,]+(?:\.\d{2})?)/i]);
  f.perquisites17_2 = first(partB, [/Value\s+of\s+perquisites\s+under\s+section\s+17\s*\(\s*2\s*\)[\s\S]{0,100}?([\d,]+(?:\.\d{2})?)/i]);
  f.profits17_3 = first(partB, [/Profits\s+in\s+lieu\s+of\s+salary\s+under\s+section\s+17\s*\(\s*3\s*\)[\s\S]{0,100}?([\d,]+(?:\.\d{2})?)/i]);
  f.grossSalary = first(partB, [/\(d\)\s+Total\s+([\d,]+(?:\.\d{2})?)/i]);
  f.otherEmployerSalary = first(partB, [/Reported\s+total\s+amount\s+of\s+salary\s+received\s+from\s+other\s+employer\(s\)\s+([\d,]+(?:\.\d{2})?)/i]);
  f.exemptions10 = first(partB, [/Total\s+amount\s+of\s+exemption\s+claimed\s+under\s+section\s+10\s*\n\s*\(i\)\s+([\d,]+(?:\.\d{2})?)/i]);
  f.currentEmployerSalary = first(partB, [/Total\s+amount\s+of\s+salary\s+received\s+from\s+current\s+employer\s*\n\s*3\.\s+([\d,]+(?:\.\d{2})?)/i]);
  f.standardDeduction = first(partB, [/Standard\s+deduction\s+under\s+section\s+16\s*\(\s*ia\s*\)\s+([\d,]+(?:\.\d{2})?)/i]);
  f.entertainmentAllowance = first(partB, [/Entertainment\s+allowance\s+under\s+section\s+16\s*\(\s*ii\s*\)\s+([\d,]+(?:\.\d{2})?)/i]);
  f.professionalTax = first(partB, [/Tax\s+on\s+employment\s+under\s+section\s+16\s*\(\s*iii\s*\)\s+([\d,]+(?:\.\d{2})?)/i]);
  f.section16Total = first(partB, [/Total\s+amount\s+of\s+deductions\s+under\s+section\s+16[^\n]*?([\d,]+(?:\.\d{2})?)\s*$/im]);
  f.salaryIncome = first(partB, [/Income\s+chargeable\s+under\s+the\s+head\s+["“]?Salaries["”]?[^\n]*?([\d,]+(?:\.\d{2})?)\s*$/im]);
  f.houseProperty = first(partB, [/Income\s+\(or\s+admissible\s+loss\)\s+from\s+house\s+property[\s\S]{0,120}?(-?[\d,]+(?:\.\d{2})?)/i]);
  f.otherSources = first(partB, [/Income\s+under\s+the\s+head\s+Other\s+Sources\s+offered\s+for\s+TDS\s+([\d,]+(?:\.\d{2})?)/i]);
  f.otherIncomeTotal = first(partB, [/Total\s+amount\s+of\s+other\s+income\s+reported[^\n]*\n\s*8\.\s+([\d,]+(?:\.\d{2})?)/i]);
  f.grossTotalIncome = first(partB, [/Gross\s+total\s+income\s+\(6\+8\)\s+([\d,]+(?:\.\d{2})?)/i]);
  const via = partB.slice(Math.max(0, partB.search(/Deductions\s+under\s+Chapter\s+VI-A/i)));
  f.deduction80C = formValue(via, "provident fund etc. under section 80C", "\\(a\\)");
  f.deduction80CCC = formValue(via, "under section 80CCC", "\\(b\\)");
  f.deduction80CCD1 = formValue(via, "scheme under section 80CCD (1)", "\\(c\\)");
  f.deduction80CGroup = first(partB, [/Total\s+deduction\s+under\s+section\s+80C,\s*80CCC\s+and\s+80CCD\s*\(\s*1\s*\)[\s\S]{0,70}?([\d,]+(?:\.\d{2})?)\s*$/im]);
  f.deduction80CCD1B = formValue(via, "pension scheme under section 80CCD (1B)", "\\(e\\)");
  f.deduction80CCD2 = formValue(via, "scheme under section 80CCD (2)", "\\(f\\)");
  f.deduction80D = formValue(via, "80D", "\\(g\\)");
  f.deduction80E = formValue(via, "80E", "\\(h\\)");
  f.deduction80CCHEmployee = formValue(via, "Scheme under section 80CCH", "\\(i\\)");
  f.deduction80CCHGovernment = formValue(via, "to Agnipath Scheme under section 80CCH", "\\(j\\)");
  f.deduction80G = formValue(via, "charitable institutions, etc. under section 80G", "\\(k\\)");
  f.deduction80TTA = formValue(via, "under section 80TTA", "\\(l\\)");
  f.otherVIA = first(partB, [/Total\s+of\s+amount\s+deductible\s+under\s+any\s+other\s+provision\(s\)\s+of[\s\S]{0,110}?([\d,]+(?:\.\d{2})?)/i]);
  f.chapterVIA = first(partB, [/Aggregate\s+of\s+deductible\s+amount\s+under\s+Chapter\s+VI-A\s*\n\s*11\.\s+([\d,]+(?:\.\d{2})?)/i]);
  f.taxableIncome = first(partB, [/Total\s+taxable\s+income\s+\(9-11\)\s+([\d,]+(?:\.\d{2})?)/i]);
  f.taxOnIncome = first(partB, [/Tax\s+on\s+total\s+income\s+([\d,]+(?:\.\d{2})?)/i]);
  f.rebate87A = first(partB, [/Rebate\s+under\s+section\s+87A[^0-9]*([\d,]+(?:\.\d{2})?)/i]);
  f.surcharge = first(partB, [/Surcharge,\s*wherever\s+applicable\s+([\d,]+(?:\.\d{2})?)/i]);
  f.cess = first(partB, [/Health\s+and\s+education\s+cess\s+([\d,]+(?:\.\d{2})?)/i]);
  f.taxPayable = first(partB, [/Tax\s+payable\s+\(13\+15\+16-14\)\s+([\d,]+(?:\.\d{2})?)/i]);
  f.relief89 = first(partB, [/Relief\s+under\s+section\s+89[\s\S]{0,60}?([\d,]+(?:\.\d{2})?)/i]);
  f.form12BaaTds = first(partB, [/Tax\s+deducted\s+at\s+source\s+as\s+per\s+Form\s+No\.\s*12BAA[\s\S]{0,120}?([\d,]+(?:\.\d{2})?)/i]);
  f.form12BaaTcs = first(partB, [/Tax\s+collected\s+at\s+source\s+as\s+per\s+Form\s+No\.\s*12BAA[\s\S]{0,120}?([\d,]+(?:\.\d{2})?)/i]);
  f.netTaxPayable = first(partB, [/Net\s+tax\s+payable\s+\(17-18-19-20\)\s+([\d,]+(?:\.\d{2})?)/i]);
  return f;
}

export function categoryValue(text: string, label: RegExp) {
  const source = label.source;
  return first(text, [
    new RegExp(`\\d+\\s+(?:${source})\\s+([\\d,]+(?:\\.\\d{2})?)\\s+[\\d,]+`, "i"),
    new RegExp(`(?:${source})[^\\n]{0,180}?([\\d,]+(?:\\.\\d{2})?)`, "i"),
  ]);
}

export function parsePayslip(text: string) {
  const monthMatch = text.match(/Payslip\s+for\s+the\s+month\s+of\s+([A-Za-z]+)\s+(\d{4})/i);
  const salary = first(text, [
    /Total\s+Earnings:INR\.\s*([\d,]+(?:\.\d{2})?)/i,
    /Total\s+Earnings:INR\.[^\n]*\n\s*([\d,]+(?:\.\d{2})?)/i,
  ]);
  const tds = first(text, [/INCOME\s+TAX\s+([\d,]+(?:\.\d{2})?)/i]);
  const month = monthMatch
    ? new Date(`${monthMatch[1]} 1, ${monthMatch[2]}`).toLocaleString("en", { month: "short", year: "numeric" })
    : undefined;
  return { month, salary, tds };
}

function makeFinding(status: AuditStatus, section: string, title: string, detail: string): Finding {
  return { status, section, title, detail };
}

function compareFinding(section: string, title: string, leftName: string, left?: number, rightName?: string, right?: number, tolerance = 1): Finding {
  if (left == null || right == null) return makeFinding("missing", section, title, `Could not compare because ${left == null ? leftName : rightName} was not found.`);
  const difference = Math.abs(left - right);
  return difference <= tolerance
    ? makeFinding("pass", section, title, `${leftName} and ${rightName} match at ${money(left)}.`)
    : makeFinding("warning", section, title, `${leftName} is ${money(left)}; ${rightName} is ${money(right)}. Difference: ${money(difference)}.`);
}

async function analyze(files: File[], password: string): Promise<AuditResult> {
  const result: AuditResult = {
    documents: { form16: [], ais: [], tis: [], payslip: [] },
    form16: {}, categories: categoryDefs.map(([key, label]) => ({ key, label })),
    monthly: months.map(month => ({ month })), findings: [], errors: [],
  };
  const byMonth = new Map(result.monthly.map(row => [row.month, row]));
  const payslipSalary: number[] = [];
  const payslipTds: number[] = [];

  for (const file of files) {
    let text = "";
    try {
      text = await pdfText(file, /ais|tis/i.test(file.name) ? password : "");
    } catch {
      result.errors.push(`Could not read ${file.name}. Check its PDF password.`);
      continue;
    }

    if (/FORM\s+NO\.\s*16/i.test(text)) {
      result.documents.form16.push(file.name);
      result.form16 = { ...result.form16, ...parseForm16(text) };
    } else if (/Annual\s+Information\s+Statement/i.test(text)) {
      result.documents.ais.push(file.name);
      const salarySection = text.split(/\n?Dividend/i, 1)[0];
      result.aisSalary = first(salarySection, [/TDS-192\s+Salary\s+received\s+\(Section\s+192\).*?\)\s+\d+\s+([\d,]+)/i]);
      const row = /\d+\s+Q[1-4]\([^)]+\)\s+(\d{2}\/\d{2}\/\d{4})\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)\s+Active/gi;
      let match; let aisTds = 0;
      while ((match = row.exec(salarySection))) {
        const [dd, mm, yyyy] = match[1].split("/");
        const label = new Date(Number(yyyy), Number(mm) - 1, Number(dd)).toLocaleString("en", { month: "short", year: "numeric" });
        const item = byMonth.get(label);
        if (item) { item.ais = amount(match[2]); item.aisTds = amount(match[3]); aisTds += item.aisTds || 0; }
      }
      result.aisTds = aisTds || undefined;
      result.categories = result.categories.map((category, index) => ({ ...category, ais: categoryValue(text, categoryDefs[index][2]) }));
    } else if (/Taxpayer\s+Information\s+Summary/i.test(text)) {
      result.documents.tis.push(file.name);
      result.tisSalary = first(text, [/\d+\s+Salary\s+([\d,]+(?:\.\d{2})?)\s+[\d,]+/i]);
      result.categories = result.categories.map((category, index) => ({ ...category, tis: categoryValue(text, categoryDefs[index][2]) }));
    } else if (/Payslip\s+for\s+the\s+month\s+of/i.test(text)) {
      result.documents.payslip.push(file.name);
      const { month, salary, tds } = parsePayslip(text);
      if (month) {
        const item = byMonth.get(month);
        if (item) {
          item.payslip = salary;
          item.payslipTds = tds;
          if (salary != null) payslipSalary.push(salary);
          if (tds != null) payslipTds.push(tds);
        }
      }
    } else {
      result.errors.push(`${file.name} was read but its document type was not recognized.`);
    }
  }

  result.payslipSalary = sum(payslipSalary);
  result.payslipTds = sum(payslipTds);
  const f = result.form16;
  result.findings.push(compareFinding("Salary", "Form 16 salary vs AIS", "Form 16 section 17(1)", f.salary17_1, "AIS salary", result.aisSalary));
  result.findings.push(compareFinding("Salary", "Form 16 salary vs TIS", "Form 16 section 17(1)", f.salary17_1, "TIS salary", result.tisSalary));
  result.findings.push(compareFinding("Salary", "Form 16 salary vs payslips", "Form 16 section 17(1)", f.salary17_1, "uploaded payslip total", result.payslipSalary));
  result.findings.push(compareFinding("TDS", "Form 16 TDS vs AIS", "Form 16 Part A TDS", f.partATds, "AIS TDS", result.aisTds, 10));
  result.findings.push(compareFinding("TDS", "Form 16 TDS vs payslips", "Form 16 Part A TDS", f.partATds, "uploaded payslip TDS", result.payslipTds, 10));
  result.findings.push(compareFinding("Computation", "Gross salary arithmetic", "Form 16 gross salary", f.grossSalary, "17(1)+17(2)+17(3)", sum([f.salary17_1, f.perquisites17_2, f.profits17_3])));
  result.findings.push(compareFinding("Computation", "Section 16 arithmetic", "Form 16 section 16 total", f.section16Total, "component total", sum([f.standardDeduction, f.entertainmentAllowance, f.professionalTax])));
  result.findings.push(compareFinding("Computation", "Salary income arithmetic", "Form 16 salary income", f.salaryIncome, "salary after exemptions and section 16", f.currentEmployerSalary != null && f.section16Total != null ? f.currentEmployerSalary + (f.otherEmployerSalary || 0) - f.section16Total : undefined));
  result.findings.push(compareFinding("Computation", "Gross total income arithmetic", "Form 16 gross total income", f.grossTotalIncome, "salary plus other income", sum([f.salaryIncome, f.houseProperty, f.otherSources])));
  result.findings.push(compareFinding("Deductions", "Taxable income arithmetic", "Form 16 taxable income", f.taxableIncome, "gross total income less Chapter VI-A", f.grossTotalIncome != null && f.chapterVIA != null ? f.grossTotalIncome - f.chapterVIA : undefined));
  result.findings.push(compareFinding("Tax", "Tax payable arithmetic", "Form 16 tax payable", f.taxPayable, "tax + surcharge + cess - rebate", f.taxOnIncome != null ? f.taxOnIncome + (f.surcharge || 0) + (f.cess || 0) - (f.rebate87A || 0) : undefined, 2));
  result.findings.push(compareFinding("Tax", "Net tax vs TDS deducted", "Form 16 net tax payable", f.netTaxPayable, "Form 16 Part A TDS", f.partATds, 10));

  const otherAis = sum(result.categories.filter(category => !["securitiesPurchase"].includes(category.key)).map(category => category.tis ?? category.ais));
  if ((otherAis || 0) > 0 && (f.otherSources || 0) === 0) {
    result.findings.push(makeFinding("warning", "AIS income", "AIS/TIS income not reflected in employer Form 16", `${money(otherAis)} of non-salary information was detected. Form 16 shows ${money(f.otherSources)} as other sources reported to the employer. Verify this separately in the ITR; Form 16 is not expected to contain all AIS income.`));
  } else {
    result.findings.push(makeFinding("info", "AIS income", "Other AIS/TIS categories", "Review each category before filing. AIS entries are information signals and may need confirmation or correction."));
  }
  const monthlyMismatch = result.monthly.filter(row => row.ais != null && row.payslip != null && !close(row.ais, row.payslip)).map(row => row.month);
  if (monthlyMismatch.length) result.findings.push(makeFinding("warning", "Salary", "Monthly salary mismatch", monthlyMismatch.join(", ")));
  return result;
}

function StatusPill({ status }: { status: AuditStatus }) {
  return <span className={`status ${status}`}>{statusLabel[status]}</span>;
}

function ValueRow({ label, value, note }: { label: string; value?: number; note?: string }) {
  return <div className="value-row"><div><b>{label}</b>{note && <small>{note}</small>}</div><strong>{money(value)}</strong><StatusPill status={value == null ? "missing" : "info"} /></div>;
}

function CompareRow({ label, form16, ais, tis, payslips }: { label: string; form16?: number; ais?: number; tis?: number; payslips?: number }) {
  const available = [form16, ais, tis, payslips].filter((value): value is number => value != null);
  const matched = available.length >= 2 && available.every(value => Math.abs(value - available[0]) <= 10);
  return <tr><td>{label}</td><td>{money(form16)}</td><td>{money(ais)}</td><td>{money(tis)}</td><td>{money(payslips)}</td><td><StatusPill status={available.length < 2 ? "missing" : matched ? "pass" : "warning"} /></td></tr>;
}

export default function AuditApp() {
  const [files, setFiles] = useState<File[]>([]);
  const [password, setPassword] = useState("");
  const [result, setResult] = useState<AuditResult>();
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("overview");
  const [install, setInstall] = useState<any>();

  useEffect(() => {
    navigator.serviceWorker?.register(`${import.meta.env.BASE_URL}sw.js`);
    const handler = (event: any) => { event.preventDefault(); setInstall(event); };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  const addFiles = (selected: FileList | null) => {
    const unique = new Map([...files, ...Array.from(selected || [])].map(file => [`${file.name}:${file.size}:${file.lastModified}`, file]));
    setFiles(Array.from(unique.values()));
  };
  const run = async () => { setBusy(true); setResult(await analyze(files, password)); setBusy(false); setTab("overview"); };
  const score = useMemo(() => {
    if (!result) return 0;
    const relevant = result.findings.filter(finding => finding.status !== "info");
    const passes = relevant.filter(finding => finding.status === "pass").length;
    return relevant.length ? Math.round((passes / relevant.length) * 100) : 0;
  }, [result]);

  if (!result) return <main className="audit-shell">
    <header className="hero"><div><span className="eyebrow">Private tax audit · on-device</span><h1>Form 16 & AIS audit</h1><p>Reconcile salary, TDS, deductions, other AIS income and the Form 16 tax computation without uploading documents.</p></div>{install && <button className="install" onClick={() => install.prompt()}>Install app</button>}</header>
    <section className="upload card"><h2>Add audit documents</h2><p className="muted">Best coverage: Form 16, AIS, TIS and all 12 payslips for FY 2025-26.</p><label className="drop"><input type="file" accept="application/pdf" multiple onChange={event => { addFiles(event.target.files); event.currentTarget.value = ""; }} /><b>{files.length ? "Add more PDF files" : "Choose PDF files"}</b><span>Multiple selections are appended, not replaced</span></label><div className="filecount">{files.length ? `${files.length} files selected` : "No files selected"}</div>{files.length > 0 && <div className="filelist">{files.map(file => <div className="fileitem" key={`${file.name}:${file.size}:${file.lastModified}`}><span title={file.name}>{file.name}</span><button type="button" onClick={() => setFiles(current => current.filter(item => item !== file))}>Remove</button></div>)}</div>}<label>AIS/TIS PDF password<input type="password" value={password} onChange={event => setPassword(event.target.value)} placeholder="Used only on this device" /></label><button className="primary" disabled={!files.length || busy} onClick={run}>{busy ? "Running full audit…" : "Run tax audit"}</button><small>Documents, passwords and extracted values remain in this browser session.</small></section>
    <footer>Audit assistance only · Verify material findings before filing your ITR</footer>
  </main>;

  const f = result.form16;
  const tabs: [Tab, string][] = [["overview","Overview"],["salary","Salary"],["tds","TDS"],["deductions","Deductions"],["income","AIS income"],["tax","Tax computation"],["documents","Documents"]];
  const severe = result.findings.filter(finding => finding.status === "warning").length;
  const missing = result.findings.filter(finding => finding.status === "missing").length;
  const salaryReference = result.aisSalary ?? result.tisSalary ?? result.payslipSalary;
  const salaryGap = f.salary17_1 != null && salaryReference != null ? Math.abs(f.salary17_1 - salaryReference) : undefined;
  const payslipReference = result.aisSalary ?? result.tisSalary;
  const payslipGap = result.payslipSalary != null && payslipReference != null ? Math.abs(result.payslipSalary - payslipReference) : undefined;
  const tdsValues = [f.partATds, result.aisTds, result.payslipTds].filter((value): value is number => value != null);
  const tdsGap = tdsValues.length >= 2 ? Math.max(...tdsValues) - Math.min(...tdsValues) : undefined;
  return <main className="audit-shell">
    <header className="result-header"><div><span className="eyebrow">FY 2025-26 · AY 2026-27</span><h1>Tax audit report</h1><p>Automated document reconciliation. Review warnings and missing coverage before filing.</p></div><div className={`score ${score >= 80 ? "good" : score >= 50 ? "medium" : "low"}`}><b>{score}</b><span>audit score</span></div></header>
    <div className="result-actions"><button onClick={() => setResult(undefined)}>← New audit</button><span>{severe} warnings · {missing} incomplete checks</span></div>
    {result.errors.map(error => <div className="warning-banner" key={error}>{error}</div>)}
    <nav className="audit-tabs" aria-label="Audit sections">{tabs.map(([key, label]) => <button className={tab === key ? "active" : ""} onClick={() => setTab(key)} key={key}>{label}</button>)}</nav>

    {tab === "overview" && <>
      <section className="summary-grid">
        <article><span>Supported salary</span><b>{money(mode([f.salary17_1,result.aisSalary,result.tisSalary,result.payslipSalary]))}</b></article>
        <article className={salaryGap != null && salaryGap > 10 ? "gap-alert" : "gap-ok"}><span>Form 16 vs AIS/TIS gap</span><b>{money(salaryGap)}</b><small>{salaryGap == null ? "Needs both sources" : salaryGap > 10 ? "Review discrepancy" : "Matched"}</small></article>
        <article className={payslipGap != null && payslipGap > 10 ? "gap-alert" : "gap-ok"}><span>Payslips vs AIS/TIS gap</span><b>{money(payslipGap)}</b><small>{payslipGap == null ? "Needs both sources" : payslipGap > 10 ? "Review discrepancy" : "Matched"}</small></article>
        <article className={tdsGap != null && tdsGap > 10 ? "gap-alert" : "gap-ok"}><span>TDS source gap</span><b>{money(tdsGap)}</b><small>{tdsGap == null ? "Needs two sources" : tdsGap > 10 ? "Review discrepancy" : "Matched"}</small></article>
        <article><span>Form 16 taxable income</span><b>{money(f.taxableIncome)}</b></article>
        <article><span>Form 16 TDS</span><b>{money(f.partATds)}</b></article>
        <article><span>Other AIS/TIS signals</span><b>{money(sum(result.categories.map(category => category.tis ?? category.ais)))}</b></article>
      </section>
      <section className="card"><div className="section-title"><div><span className="eyebrow">Priority review</span><h2>Audit findings</h2></div></div><div className="finding-list">{result.findings.map((finding, index) => <article className={`finding ${finding.status}`} key={`${finding.title}-${index}`}><StatusPill status={finding.status} /><div><span>{finding.section}</span><h3>{finding.title}</h3><p>{finding.detail}</p></div></article>)}</div></section>
    </>}

    {tab === "salary" && <>
      <section className="card"><h2>Salary reconciliation</h2><div className="tablewrap"><table><thead><tr><th>Item</th><th>Form 16</th><th>AIS</th><th>TIS</th><th>Payslips</th><th>Status</th></tr></thead><tbody><CompareRow label="Gross salary / section 17(1)" form16={f.salary17_1} ais={result.aisSalary} tis={result.tisSalary} payslips={result.payslipSalary}/><CompareRow label="TDS" form16={f.partATds} ais={result.aisTds} payslips={result.payslipTds}/></tbody></table></div></section>
      <section className="card"><h2>Form 16 salary components</h2><div className="values"><ValueRow label="Salary under section 17(1)" value={f.salary17_1}/><ValueRow label="Perquisites under section 17(2)" value={f.perquisites17_2}/><ValueRow label="Profits in lieu under section 17(3)" value={f.profits17_3}/><ValueRow label="Gross salary" value={f.grossSalary}/><ValueRow label="Salary from other employers" value={f.otherEmployerSalary}/><ValueRow label="Section 10 exemptions" value={f.exemptions10}/><ValueRow label="Income chargeable under Salaries" value={f.salaryIncome}/></div></section>
      <section className="card"><h2>Monthly AIS vs payslips</h2><div className="tablewrap"><table><thead><tr><th>Month</th><th>Payslip</th><th>AIS</th><th>Difference</th></tr></thead><tbody>{result.monthly.map(row => <tr key={row.month}><td>{row.month}</td><td>{money(row.payslip)}</td><td>{money(row.ais)}</td><td className={row.payslip != null && row.ais != null && !close(row.payslip,row.ais) ? "red" : ""}>{row.payslip != null && row.ais != null ? money(row.payslip-row.ais) : "—"}</td></tr>)}</tbody></table></div></section>
    </>}

    {tab === "tds" && <>
      <section className="summary-grid"><article><span>Form 16 Part A</span><b>{money(f.partATds)}</b></article><article><span>AIS section 192</span><b>{money(result.aisTds)}</b></article><article><span>Payslip deductions</span><b>{money(result.payslipTds)}</b></article><article><span>Form 16 net tax</span><b>{money(f.netTaxPayable)}</b></article></section>
      <section className="card"><h2>TDS findings</h2>{result.findings.filter(finding => finding.section === "TDS" || finding.title.includes("Net tax")).map((finding,index) => <article className={`finding ${finding.status}`} key={index}><StatusPill status={finding.status}/><div><h3>{finding.title}</h3><p>{finding.detail}</p></div></article>)}</section>
      <section className="card"><h2>Monthly TDS evidence</h2><div className="tablewrap"><table><thead><tr><th>Month</th><th>Payslip TDS</th><th>AIS TDS</th><th>Difference</th></tr></thead><tbody>{result.monthly.map(row => <tr key={row.month}><td>{row.month}</td><td>{money(row.payslipTds)}</td><td>{money(row.aisTds)}</td><td>{row.payslipTds != null && row.aisTds != null ? money(row.payslipTds-row.aisTds) : "—"}</td></tr>)}</tbody></table></div></section>
    </>}

    {tab === "deductions" && <section className="card"><h2>Exemptions and deductions</h2><div className="values"><ValueRow label="Section 10 exemptions" value={f.exemptions10}/><ValueRow label="Standard deduction 16(ia)" value={f.standardDeduction}/><ValueRow label="Entertainment allowance 16(ii)" value={f.entertainmentAllowance}/><ValueRow label="Professional tax 16(iii)" value={f.professionalTax}/><ValueRow label="80C" value={f.deduction80C}/><ValueRow label="80CCC" value={f.deduction80CCC}/><ValueRow label="80CCD(1)" value={f.deduction80CCD1}/><ValueRow label="80CCD(1B)" value={f.deduction80CCD1B}/><ValueRow label="80CCD(2)" value={f.deduction80CCD2}/><ValueRow label="80D" value={f.deduction80D}/><ValueRow label="80E" value={f.deduction80E}/><ValueRow label="80G" value={f.deduction80G}/><ValueRow label="80TTA" value={f.deduction80TTA}/><ValueRow label="Other Chapter VI-A" value={f.otherVIA}/><ValueRow label="Aggregate Chapter VI-A" value={f.chapterVIA}/></div><div className="advice">AIS normally does not validate personal deduction eligibility. Compare these amounts with your investment, insurance, donation and loan-interest proofs before filing.</div></section>}

    {tab === "income" && <>
      <section className="card"><h2>AIS/TIS information categories</h2><p className="muted">These are information signals, not automatically taxable amounts. Confirm duplicates, ownership and transaction treatment.</p><div className="tablewrap"><table><thead><tr><th>Category</th><th>AIS</th><th>TIS</th><th>Employer Form 16</th><th>Review</th></tr></thead><tbody>{result.categories.map(category => <tr key={category.key}><td>{category.label}</td><td>{money(category.ais)}</td><td>{money(category.tis)}</td><td>{category.key.includes("Interest") || category.key === "dividend" ? money(f.otherSources) : "Not applicable"}</td><td><StatusPill status={category.ais == null && category.tis == null ? "missing" : "info"}/></td></tr>)}</tbody></table></div></section>
      <section className="card"><h2>Other income reported to employer</h2><div className="values"><ValueRow label="House property income/loss" value={f.houseProperty}/><ValueRow label="Other sources offered for TDS" value={f.otherSources}/><ValueRow label="Total other income reported" value={f.otherIncomeTotal}/></div></section>
    </>}

    {tab === "tax" && <section className="card"><h2>Form 16 tax computation chain</h2><div className="values"><ValueRow label="Income under Salaries" value={f.salaryIncome}/><ValueRow label="Other income reported" value={f.otherIncomeTotal}/><ValueRow label="Gross total income" value={f.grossTotalIncome}/><ValueRow label="Chapter VI-A deductions" value={f.chapterVIA}/><ValueRow label="Total taxable income" value={f.taxableIncome}/><ValueRow label="Tax on total income" value={f.taxOnIncome}/><ValueRow label="Rebate under 87A" value={f.rebate87A}/><ValueRow label="Surcharge" value={f.surcharge}/><ValueRow label="Health and education cess" value={f.cess}/><ValueRow label="Tax payable" value={f.taxPayable}/><ValueRow label="Relief under section 89" value={f.relief89}/><ValueRow label="Net tax payable" value={f.netTaxPayable}/><ValueRow label="TDS deducted in Part A" value={f.partATds}/></div><div className="finding-list">{result.findings.filter(finding => finding.section === "Tax" || finding.section === "Computation" || finding.section === "Deductions").map((finding,index) => <article className={`finding ${finding.status}`} key={index}><StatusPill status={finding.status}/><div><h3>{finding.title}</h3><p>{finding.detail}</p></div></article>)}</div></section>}

    {tab === "documents" && <section className="card"><h2>Audit document coverage</h2><div className="coverage">{(["form16","ais","tis","payslip"] as SourceKind[]).map(kind => <article key={kind}><StatusPill status={result.documents[kind].length ? "pass" : "missing"}/><div><h3>{kind === "form16" ? "Form 16" : kind.toUpperCase()}</h3><p>{result.documents[kind].length ? result.documents[kind].join(", ") : "No recognized document uploaded"}</p></div></article>)}</div><div className="advice">For a stronger filing audit, also compare Form 26AS, bank interest certificates, capital-gains statements and deduction proofs. This version does not submit or modify tax records.</div></section>}
    <footer>Automated audit assistance · All processing stays on this device · Verify warnings before filing</footer>
  </main>;
}
