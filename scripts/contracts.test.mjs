import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {test} from 'node:test'

function read(name) {
  return JSON.parse(readFileSync(new URL(`../shared/${name}.json`, import.meta.url), 'utf8'))
}

test('report templates have unique IDs and preserve report-specific reference intervals', () => {
  const templates = read('report-templates')
  assert.deepEqual(templates.map(template => template.id), ['vitals', 'renal', 'lipid', 'glycemic', 'urine', 'ecg', 'echo'])
  for (const template of templates) {
    assert.equal(new Set(template.fields.map(field => field.id)).size, template.fields.length)
    for (const field of template.fields) {
      assert.ok(field.type === 'text' || field.type === 'number')
      if (field.type === 'number') assert.ok(field.units.length)
      assert.equal(Object.hasOwn(field, 'referenceRange'), false)
    }
  }
})

test('dictation schema carries a transcript excerpt per prescription proposal', () => {
  const schema = read('draft.schema')
  assert.equal(schema.properties.prescriptions.items.properties.source.type, 'string')
  assert.ok(schema.properties.prescriptions.items.required.includes('source'))
  assert.equal(schema.properties.prescriptions.items.additionalProperties, false)
})

test('sign-in exposes only the four synthetic roles', () => {
  const roles = read('demo-roles')
  assert.deepEqual(roles.map(role => role.role), ['admin','lab','doctor','developer'])
  assert.equal(new Set(roles.map(role => role.username)).size, 4)
})
