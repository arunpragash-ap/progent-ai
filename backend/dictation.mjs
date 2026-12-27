export const noteFields = ['history', 'symptoms', 'findings', 'assessment', 'plan', 'followUp']

const sectionAliases = new Map([
  ['history', 'history'], ['symptoms', 'symptoms'], ['findings', 'findings'], ['exam', 'findings'],
  ['examination', 'findings'], ['assessment', 'assessment'], ['plan', 'plan'],
  ['follow-up', 'followUp'], ['follow up', 'followUp'],
])
const spokenSections = [
  ['followUp', /^(?:follow[ -]up|return|recheck)\s/i],
  ['assessment', /^(?:(?:my|the) assessment is|impression is)\b/i],
  ['plan', /^(?:(?:my|the) plan is|do not (?:start|restart))\b/i],
  ['findings', /^(?:(?:her|his|their) )?(?:clinic(?:al)? |today(?:'s|’s)? )?(?:blood pressure|bp\b|pulse|heart rate|temperature|on (?:exam|examination)\b)/i],
  ['history', /^(?:the patient|patient|she|he|they) (?:reports? taking|takes?|previously took|is taking)\b/i],
  ['symptoms', /^(?:(?:(?:no|and)\s+)?(?:chest pain|shortness of breath|dizziness|breathlessness|headache|fainting)\b|(?:the patient|patient|she|he|they) (?:reports?|den(?:y|ies)|complains? of|feels?)\b)/i],
]
const spokenTransitions = /(?:^|[\s,;])((?:(?:the patient|patient|she|he|they) (?:reports?|denies|complains? of|previously took|takes?|is taking)|(?:(?:her|his|their) )?(?:(?:clinic(?:al)?|today(?:['’]s)?) )?(?:blood pressure|bp|pulse|heart rate|temperature) (?:today|was|is)|on (?:exam|examination)|no (?:chest pain|dizziness|breathlessness|headache)|(?:(?:my|the) assessment is|impression is)|(?:my|the) plan is|(?:for )?today(?:['’]s|s) prescription|do not (?:start|restart)|(?:follow[ -]up|return|recheck) (?:in|on|after)))\b/gi
const units = new Map([
  ['mg', 'mg'], ['milligram', 'mg'], ['milligrams', 'mg'], ['mcg', 'mcg'], ['microgram', 'mcg'],
  ['micrograms', 'mcg'], ['g', 'g'], ['gram', 'g'], ['grams', 'g'], ['ml', 'mL'],
  ['millilitre', 'mL'], ['millilitres', 'mL'], ['milliliter', 'mL'], ['milliliters', 'mL'],
])
const ones = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve',
  'thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen']
const tens = ['twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety']
const wordNumber = `(?:${[...ones.slice(10), ...tens.map(word => `${word}(?:[ -](?:${ones.slice(1,10).join('|')}))?`), ...ones.slice(0,10)].join('|')})`
const quantity = `(?:\\d+(?:\\.\\d+)?|${wordNumber})`
const doseQuantity = `(${quantity})\\s*(${[...units.keys()].join('|')})\\b`
const dosePattern = new RegExp(`^(.+?)\\s+${doseQuantity}(.*)$`, 'i')
const extraDose = new RegExp(`\\b${doseQuantity}`, 'i')
const spokenDoseRange = new RegExp(`\\b${quantity}\\s*(?:to|through|[–—]|\\s+-\\s+)\\s*${doseQuantity}`, 'i')
const numericDoseRange = /\b\d+(?:\.\d+)?\s*-\s*\d/
const durationPattern = new RegExp(`\\bfor\\s+(${quantity})\\s+(days?|weeks?|months?)\\b`, 'i')
const routePattern = /\b(?:by mouth|oral|orally|intranasal|topical)\b/i
const frequencyPattern = /\b(?:once daily|twice daily|once a day|twice a day|once per day|twice per day|every day|every morning|every night|daily|at bedtime)\b/i
const trailingQuantity = new RegExp(`\\b${quantity}\\s*$`, 'i')
const medicationName = /^[\p{L}][\p{L}\d'’+-]*(?:[ -][\p{L}\d'’+-]+){0,5}$/u
const todayOrder = /^(?:for\s+)?today(?:['’]s|s) prescription\b\s*[:,]?\s*(.*)$/i
const orderLead = /^(?:please\s+)?(?:prescribe\b[:\s]+|prescription\s*:\s*|rx\s*:\s*|medication\s*:\s*)(.*)$/i
const leadingFillers = /^(?:(?:uh|um|erm|please)[,\s]+)+/i
const uncertainty = /\b(?:or|maybe|possibly|unclear|unconfirmed|not|never|if|unless|except|consider|hold|don't|previously|used to|stopped|discontinue[ds]?|as needed|prn)\b/i

function numericValue(value) {
  if (/^\d/.test(value)) return value
  const [first, last] = value.toLowerCase().split(/[ -]/)
  return String(tens.includes(first) ? (tens.indexOf(first) + 2) * 10 + (last ? ones.indexOf(last) : 0) : ones.indexOf(first))
}

function prescriptionFrom(text, source) {
  const parts = text.match(dosePattern)
  const directionsText = parts?.[4] ?? ''
  const uncertain = uncertainty.test(text) || spokenDoseRange.test(text) || numericDoseRange.test(text) ||
    extraDose.test(directionsText) || /^\s*\//.test(directionsText) || /\b(?:point|hundred|thousand|and)\s*$/i.test(parts?.[1] ?? '')
  const directions = uncertain ? '' : text
  const routeMatch = directions.match(routePattern)
  const frequencyMatch = directions.match(frequencyPattern)
  const duration = directions.match(durationPattern)
  const routeText = routeMatch?.[0] ?? ''
  const route = /^(by mouth|orally)$/i.test(routeText) ? 'oral' : routeText
  const frequency = frequencyMatch?.[0] ?? ''
  const directionStart = Math.min(routeMatch?.index ?? Infinity, frequencyMatch?.index ?? Infinity, duration?.index ?? Infinity)
  const nameEnd = Math.min(parts?.[1]?.length ?? directions.length, directionStart)
  const name = directions.slice(0,nameEnd).replace(/[,.!?;]+\s*$/, '').trim()
  const medication = parts || (medicationName.test(name) && !trailingQuantity.test(name)) ? name.slice(0,140) : ''
  const [, , quantityText = '', unit = ''] = uncertain ? [] : parts ?? []
  const dose = quantityText && `${numericValue(quantityText)} ${units.get(unit.toLowerCase())}`
  return {medication, dose, route, frequency, duration: duration ? `${numericValue(duration[1])} ${duration[2]}` : '', instructions:'', source}
}

function prescriptionClauses(text) {
  const clauses = text.split(/\s*;\s*|\s+(?:and|then)\s+prescribe\s+|\s*,?\s+and\s+/i)
  return clauses.length > 1 && clauses.every(clause => dosePattern.test(clause) && !uncertainty.test(clause)) ? clauses : [text]
}

function spokenOrder(line) {
  const today = line.match(todayOrder)
  const instruction = today?.[1] ?? line.match(orderLead)?.[1]
  if (instruction === undefined) return undefined
  const withoutFillers = instruction.replace(leadingFillers,'')
  return today ? withoutFillers.replace(/^prescribed?\b[:,\s]+/i,'').replace(leadingFillers,'') : withoutFillers
}

function restartedOrder(text, line, nextLine) {
  const fragment = text.match(/^([a-z]{2,4})[.!]?$/i)?.[1]
  if (!fragment || !nextLine || !/\b(?:uh|um|erm)\b/i.test(line)) return undefined
  const recovered = prescriptionFrom(nextLine,`${line} ${nextLine}`.slice(0,800))
  const sameOpening = recovered.medication.toLowerCase().startsWith(fragment.slice(0,2).toLowerCase())
  if (sameOpening && recovered.dose && recovered.route && recovered.frequency) return recovered
}

function spokenLines(transcript) {
  return transcript.split(/\n+|(?<=[.!?])\s+/).flatMap(sentence => {
    if (/^[a-z -]+:\s+/i.test(sentence)) return [sentence]
    const cuts = [0]
    for (const match of sentence.matchAll(spokenTransitions)) {
      const at = match.index + match[0].indexOf(match[1])
      if (!at || (/^no\s/i.test(match[1]) && /\b(?:reports?|denies|and|with|without)\s*$/i.test(sentence.slice(0,at)))) continue
      cuts.push(at)
    }
    return cuts.map((start,index) => sentence.slice(start,cuts[index + 1]))
  })
}

export function localDraft(transcript) {
  const note = Object.fromEntries(noteFields.map(field => [field, '']))
  const prescriptions = []
  const warnings = new Set()
  const lines = spokenLines(transcript).map(line => line.trim()).filter(Boolean)
  let previousField
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    const order = spokenOrder(line)
    if (order !== undefined) {
      previousField = undefined
      const restarted = restartedOrder(order,line,lines[index + 1])
      if (restarted) {
        prescriptions.push(restarted)
        index++
        continue
      }
      for (const clause of prescriptionClauses(order)) {
        const item = prescriptionFrom(clause, line.slice(0, 800))
        if (!item.medication || !item.dose || !item.route || !item.frequency) warnings.add('Some prescription details could not be captured. Check the transcript before approval.')
        prescriptions.push(item)
      }
      continue
    }
    const labeled = line.match(/^([a-z -]+):\s*(.+)$/i)
    const section = sectionAliases.get(labeled?.[1].toLowerCase())
    const inferred = spokenSections.find(([, pattern]) => pattern.test(line))?.[0]
    const continuation = previousField === 'plan' && /^and\s/i.test(line)
    const field = section ?? inferred ?? (continuation ? 'plan' : 'history')
    const value = section ? labeled[2] : line
    if (field === 'symptoms' && /(?:\?|\bdenies\.?)$/i.test(value)) {
      warnings.add('Check the symptom wording against the recording before approval.')
    }
    note[field] = [note[field], value].filter(Boolean).join('\n')
    previousField = field
  }

  if (Object.values(note).some(value => value.length > 1_600)) warnings.add('Long note sections were shortened. The full transcript is available for review.')
  if (prescriptions.length > 12) warnings.add('Only the first 12 prescription rows are shown. Check the full transcript.')
  return {
    note: Object.fromEntries(noteFields.map(field => [field, note[field].slice(0, 1_600)])),
    prescriptions: prescriptions.slice(0, 12), warnings: [...warnings],
    provider: 'local formatting',
  }
}
