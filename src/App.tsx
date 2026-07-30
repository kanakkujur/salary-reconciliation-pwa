import { useEffect, useMemo, useState } from "react";

type MonthRow = { month: string; payslip?: number; ais?: number; payslipTds?: number; aisTds?: number };
type Result = {
  partA?: number; partB?: number; ais?: number; tis?: number; payslips?: number;
  formTds?: number; aisTds?: number; payslipTds?: number; reference?: number;
  monthly: MonthRow[]; issues: string[]; errors: string[];
};

const months = ["Apr 2025","May 2025","Jun 2025","Jul 2025","Aug 2025","Sep 2025","Oct 2025","Nov 2025","Dec 2025","Jan 2026","Feb 2026","Mar 2026"];
const money = (v?: number) => v == null ? "Not found" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(v);
const amount = (v?: string) => v ? Number(v.replaceAll(",", "")) : undefined;
const first = (text: string, patterns: RegExp[]) => { for (const p of patterns) { const m = text.match(p); if (m) return amount(m[1]); } return undefined; };

async function pdfText(file: File, password: string) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = `${import.meta.env.BASE_URL}pdf.worker.min.mjs`;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), password: password || undefined });
  const pdf = await task.promise;
  const pages: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    pages.push(content.items.map((x: any) => x.str || "").join(" "));
  }
  return pages.join("\n");
}

function mode(values: (number | undefined)[]) {
  const clean = values.filter((x): x is number => x != null).map(Math.round);
  if (!clean.length) return undefined;
  return clean.sort((a,b) => clean.filter(v => v === a).length - clean.filter(v => v === b).length).at(-1);
}

async function analyze(files: File[], password: string): Promise<Result> {
  const out: Result = { monthly: months.map(month => ({ month })), issues: [], errors: [] };
  const byMonth = new Map(out.monthly.map(x => [x.month, x]));
  for (const file of files) {
    let text = "";
    try { text = await pdfText(file, /ais|tis/i.test(file.name) ? password : ""); }
    catch { out.errors.push(`Could not read ${file.name}. Check its PDF password.`); continue; }
    if (/FORM NO\. 16/i.test(text) && /PART B/i.test(text)) {
      const partBHeading = text.search(/FORM\s+NO\.\s*16\s+PART\s+B/i);
      const a = partBHeading >= 0 ? text.slice(0, partBHeading) : text;
      const b = partBHeading >= 0 ? text.slice(partBHeading) : text;
      out.partA = first(a, [/Total\s+\(Rs\.\)\s+([\d,]+(?:\.\d{2})?)\s+[\d,]+(?:\.\d{2})?\s+[\d,]+(?:\.\d{2})?/i]);
      out.formTds = first(a, [/Total\s+\(Rs\.\)\s+[\d,]+(?:\.\d{2})?\s+([\d,]+(?:\.\d{2})?)/i]);
      out.partB = first(b, [
        /Salary\s+as\s+per\s+provisions\s+contained\s+in\s+section\s+17\s*\(\s*1\s*\)\D{0,30}([\d,]+(?:\.\d{2})?)/i,
      ]);
    } else if (/Annual Information Statement/i.test(text)) {
      const salary = text.split(/\n?Dividend/i, 1)[0];
      out.ais = first(salary, [/TDS-192\s+Salary received \(Section 192\).*?\)\s+\d+\s+([\d,]+)/i]);
      const row = /\d+\s+Q[1-4]\([^)]+\)\s+(\d{2}\/\d{2}\/\d{4})\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)\s+Active/gi;
      let m; let total = 0;
      while ((m = row.exec(salary))) {
        const [dd, mm, yyyy] = m[1].split("/"); const label = new Date(Number(yyyy), Number(mm)-1, Number(dd)).toLocaleString("en", { month: "short", year: "numeric" });
        const item = byMonth.get(label); if (item) { item.ais = amount(m[2]); item.aisTds = amount(m[3]); total += item.aisTds || 0; }
      }
      out.aisTds = total || undefined;
    } else if (/Taxpayer Information Summary/i.test(text)) {
      out.tis = first(text, [/\d+\s+Salary\s+([\d,]+)\s+[\d,]+/i]);
    } else if (/Payslip for the month of/i.test(text)) {
      const m = text.match(/Payslip for the month of\s+([A-Za-z]+)\s+(\d{4})/i);
      if (m) { const label = new Date(`${m[1]} 1, ${m[2]}`).toLocaleString("en", { month: "short", year: "numeric" }); const item = byMonth.get(label); if (item) { item.payslip = first(text, [/Total Earnings:INR\.\s*([\d,]+(?:\.\d{2})?)/i]); item.payslipTds = first(text, [/INCOME TAX\s+([\d,]+(?:\.\d{2})?)/i]); } }
    }
  }
  const p = out.monthly.map(x => x.payslip).filter((x): x is number => x != null);
  const pt = out.monthly.map(x => x.payslipTds).filter((x): x is number => x != null);
  out.payslips = p.length ? p.reduce((a,b) => a+b, 0) : undefined;
  out.payslipTds = pt.length ? pt.reduce((a,b) => a+b, 0) : undefined;
  out.reference = mode([out.ais, out.tis, out.partA, out.payslips]);
  if (out.reference != null && out.partB != null && Math.round(out.reference) !== Math.round(out.partB)) out.issues.push(`Form 16 Part B differs from supported salary by ${money(Math.abs(out.partB-out.reference))}.`);
  const mismatches = out.monthly.filter(x => x.ais != null && x.payslip != null && Math.abs(x.ais-x.payslip) >= 1).map(x => x.month);
  if (mismatches.length) out.issues.push(`Monthly AIS/payslip mismatch: ${mismatches.join(", ")}.`);
  return out;
}

export default function Home() {
  const [files, setFiles] = useState<File[]>([]); const [password, setPassword] = useState(""); const [result, setResult] = useState<Result>(); const [busy, setBusy] = useState(false); const [install, setInstall] = useState<any>();
  useEffect(() => { navigator.serviceWorker?.register(`${import.meta.env.BASE_URL}sw.js`); const h=(e:any)=>{e.preventDefault();setInstall(e)}; window.addEventListener("beforeinstallprompt",h); return()=>window.removeEventListener("beforeinstallprompt",h); }, []);
  const sources = useMemo(() => result ? [["Form 16 Part A",result.partA],["Form 16 Part B",result.partB],["AIS section 192",result.ais],["TIS salary",result.tis],["Payslips",result.payslips]] as [string,number|undefined][] : [], [result]);
  const max = Math.max(1, ...sources.map(x => x[1] || 0));
  const addFiles = (selected: FileList | null) => {
    const incoming = Array.from(selected || []);
    setFiles(current => {
      const unique = new Map(
        [...current, ...incoming].map(file => [
          `${file.name}:${file.size}:${file.lastModified}`,
          file,
        ]),
      );
      return Array.from(unique.values());
    });
  };
  const removeFile = (file: File) => setFiles(current =>
    current.filter(item =>
      `${item.name}:${item.size}:${item.lastModified}` !==
      `${file.name}:${file.size}:${file.lastModified}`,
    ),
  );
  const run = async () => { setBusy(true); setResult(await analyze(files,password)); setBusy(false); };
  return <main>
    <header><div><span className="eyebrow">Private · on-device</span><h1>Salary reconciliation</h1><p>Compare Form 16, AIS/TIS and payslips without uploading your documents.</p></div>{install && <button className="install" onClick={()=>install.prompt()}>Install app</button>}</header>
    {!result ? <section className="upload card"><h2>Select tax documents</h2><label className="drop"><input type="file" accept="application/pdf" multiple onChange={e=>{addFiles(e.target.files);e.currentTarget.value="";}}/><b>{files.length ? "Add more PDF files" : "Choose PDF files"}</b><span>Form 16, AIS/TIS and FY 2025-26 payslips</span></label><div className="filecount">{files.length ? `${files.length} files selected` : "No files selected"}</div>{files.length > 0 && <div className="filelist">{files.map(file=><div className="fileitem" key={`${file.name}:${file.size}:${file.lastModified}`}><span title={file.name}>{file.name}</span><button type="button" aria-label={`Remove ${file.name}`} onClick={()=>removeFile(file)}>Remove</button></div>)}</div>}<label>AIS/TIS password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Required only for protected PDFs"/></label><button className="primary" disabled={!files.length||busy} onClick={run}>{busy?"Analyzing on device…":"Analyze documents"}</button><small>Files and extracted values remain in this browser tab.</small></section> : <>
      <div className="actions"><button onClick={()=>setResult(undefined)}>← Start over</button></div>
      {result.errors.map(x=><div className="warning" key={x}>{x}</div>)}
      <section className="metrics"><article><span>Reference salary</span><b>{money(result.reference)}</b></article><article className={result.partB!==result.reference?"bad":""}><span>Form 16 Part B</span><b>{money(result.partB)}</b></article><article><span>Payslip total</span><b>{money(result.payslips)}</b></article><article><span>TDS deducted</span><b>{money(mode([result.aisTds,result.formTds,result.payslipTds]))}</b></article></section>
      <section className="card"><h2>Salary by source</h2>{sources.filter(x=>x[1]!=null).map(([name,value])=><div className="barrow" key={name}><div><span>{name}</span><b>{money(value)}</b></div><i className={value!==result.reference?"mismatch":""} style={{width:`${Math.max(4,(value||0)/max*100)}%`}}/></div>)}</section>
      <section className="card"><h2>Monthly comparison</h2><div className="tablewrap"><table><thead><tr><th>Month</th><th>Payslip</th><th>AIS</th><th>Difference</th></tr></thead><tbody>{result.monthly.map(r=><tr key={r.month}><td>{r.month}</td><td>{money(r.payslip)}</td><td>{money(r.ais)}</td><td className={r.ais!=null&&r.payslip!=null&&r.ais!==r.payslip?"red":""}>{r.ais!=null&&r.payslip!=null?money(r.payslip-r.ais):"—"}</td></tr>)}</tbody></table></div></section>
      <section className="card"><h2>Findings</h2>{result.issues.length?result.issues.map(x=><div className="issue" key={x}>⚠ {x}</div>):<div className="ok">✓ No discrepancy found in available figures.</div>}</section>
    </>}
    <footer>Offline-ready · All processing happens on this device</footer>
  </main>;
}