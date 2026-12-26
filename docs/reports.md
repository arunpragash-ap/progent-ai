# Report fields and range policy

The hypertension workflow prioritizes blood pressure at visits and makes selected kidney, metabolic and lipid results available during follow-up. ECG and echo can be attached as clinician-requested investigations. [ICMR hypertension workflow](https://www.icmr.gov.in/icmrobject/uploads/STWs/1793170714_cardiologyall.pdf#page=14)

Reference ranges vary by laboratory, method, unit and patient population. The application stores the reporting laboratory's interval and flag with each observation. An absent interval displays as unavailable. It never supplies a clinical cutoff or derives a diagnosis from the interval. [MedlinePlus explanation of reference ranges](https://www.medlineplus.gov/lab-tests/how-to-understand-your-lab-results/)

| Versioned report | Fields and supported units | Range handling and trend |
|---|---|---|
| Vitals | Systolic and diastolic BP in mmHg, optional pulse in bpm | Record measurement numbers and date. Chart paired BP observations or pulse over time. Clinical BP targets are outside template validation. |
| Renal function and electrolytes | Creatinine in mg/dL or µmol/L, reported eGFR in mL/min/1.73 m², sodium and potassium in mmol/L | Transcribe the lab interval or one-sided threshold if present. Preserve qualifiers like `>90` in the report. Plot exact values with matching analyte and unit. [Creatinine](https://medlineplus.gov/lab-tests/creatinine-test/) · [eGFR](https://medlineplus.gov/lab-tests/estimated-glomerular-filtration-rate-egfr-and-gfr-tests/) · [Potassium](https://medlineplus.gov/lab-tests/potassium-blood-test/) |
| Lipid profile | Total cholesterol, LDL, HDL and triglycerides in mg/dL or mmol/L | Preserve lab-provided intervals or report targets as recorded. Plot exact values by analyte and unit. [MedlinePlus cholesterol testing](https://medlineplus.gov/lab-tests/cholesterol-levels/) |
| Glucose monitoring | Fasting plasma glucose in mg/dL or mmol/L, HbA1c in % or mmol/mol | Keep specimen date, qualifiers and original unit. Separate trend series by unit. [MedlinePlus HbA1c](https://medlineplus.gov/lab-tests/hemoglobin-a1c-hba1c-test/) |
| Urine albumin | Reported urine albumin-to-creatinine ratio in mg/g or mg/mmol | Preserve the reported threshold and qualifier and plot only comparable values. [MedlinePlus urine albumin-to-creatinine ratio](https://medlineplus.gov/lab-tests/microalbumin-creatinine-ratio/) |
| ECG | Signed report impression and optional heart rate in bpm, PR, QRS and QTc in ms | Use the source report's interval or flag if supplied. Keep ECG waveform attachments available for clinician review. |
| Echocardiogram | Signed report impression and optional reported LVEF in % | Use the source report's interval or flag if supplied. Whole-percentage values accept 0–100 as a data constraint. |

## Shared fields and checks

Each record stores the template version, patient, visit, status, report and sample timestamps where available, and optional original attachment. A completed report requires at least one observation and any fields marked required by its template. A pending report can omit observations. Numeric entries use finite decimal values and optional explicit comparators. Durations and measured quantities in these templates reject negative entries as data validation. Reference ranges can be recorded as text to preserve one-sided bounds, interval units and source wording. Normal, high, low, critical and unflagged are labels entered from the source by the lab assistant. Critical lab flags surface an attention badge and remain source attributed.

Use separate validation for date formats, expected units, required measurement fields and report status. An approved facility template can optionally define a `referenceRanges` map from unit to its source interval string. The lab assistant can explicitly copy a suggested interval into the editable field. The built-in templates have no suggested ranges. Synthetic fixture intervals are examples attached to individual reports.
