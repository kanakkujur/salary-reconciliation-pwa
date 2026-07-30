import assert from "node:assert/strict";
import { categoryValue, parseForm16, parsePayslip } from "../src/AuditApp";

const sample = `
FORM NO. 16 PART B
1. Gross Salary Rs. Rs.
(a) Salary as per provisions contained in section 17(1) 2482090.00
(b) Value of perquisites under section 17(2) 0.00
(c) Profits in lieu of salary under section 17(3) 0.00
(d) Total 2482090.00
(e) Reported total amount of salary received from other employer(s) 0.00
Total amount of exemption claimed under section 10 [2(a)+2(b)] 0.00
Total amount of salary received from current employer 3. 2482090.00
(a) Standard deduction under section 16(ia) 75000.00
(b) Entertainment allowance under section 16(ii) 0.00
(c) Tax on employment under section 16(iii) 0.00
5. Total amount of deductions under section 16 75000.00
6. Income chargeable under the head "Salaries" 2407090.00
(a) Income (or admissible loss) from house property reported by employee offered for TDS 0.00
(b) Income under the head Other Sources offered for TDS 0.00
8. Total amount of other income reported 0.00
9. Gross total income (6+8) 2407090.00
(a) 100000.00 90000.00
Deduction in respect of life insurance premia, contributions to provident fund etc. under section 80C
(g) 30000.00 25000.00
Deduction in respect of health insurance premia under section 80D
(h) 0.00 0.00
Deduction in respect of interest on loan for higher education under section 80E
Aggregate of deductible amount under Chapter VI-A
11. 115000.00
12. Total taxable income (9-11) 2292090.00
13. Tax on total income 279627.00
14. Rebate under section 87A, if applicable 0.00
15. Surcharge, wherever applicable 0.00
16. Health and education cess 11185.00
17. Tax payable (13+15+16-14) 290812.00
18. Less: Relief under section 89 0.00
21. Net tax payable (17-18-19-20) 290812.00
`;

const parsed = parseForm16(sample);
assert.equal(parsed.salary17_1, 2482090);
assert.equal(parsed.standardDeduction, 75000);
assert.equal(parsed.salaryIncome, 2407090);
assert.equal(parsed.deduction80C, 90000);
assert.equal(parsed.deduction80D, 25000);
assert.equal(parsed.chapterVIA, 115000);
assert.equal(parsed.taxableIncome, 2292090);
assert.equal(parsed.netTaxPayable, 290812);
assert.equal(categoryValue("1 Dividend 12,345.00 12,345.00", /Dividend/i), 12345);
assert.equal(categoryValue("2 Interest from savings 8,765.00 8,765.00", /Interest from savings/i), 8765);
assert.deepEqual(
  parsePayslip("Payslip for the month of May 2025\nTotal Earnings:INR. 198,428.00 364,269.00 Total Deductions:INR. 63,281.00\nINCOME TAX 22,640.00"),
  { month: "May 2025", salary: 198428, tds: 22640 },
);
assert.deepEqual(
  parsePayslip("Payslip for the month of April 2025\nTotal Earnings:INR. Total Deductions:INR.\n165,841.00 165,841.00 26,062.00\nINCOME TAX 15,862.00"),
  { month: "Apr 2025", salary: 165841, tds: 15862 },
);
console.log("Form 16, AIS/TIS, and payslip parser checks passed");
