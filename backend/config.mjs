import defaultRoles from '../shared/demo-roles.json' with {type: 'json'}
import defaultTemplates from '../shared/report-templates.json' with {type: 'json'}

function configuredJson(raw, defaults, label) {
  if (!raw) return defaults
  const result = JSON.parse(raw)
  if (!Array.isArray(result) || result.length === 0) throw new Error(`${label} must be a nonempty JSON array.`)
  return result
}

export function loadConfig(env = process.env) {
  const value = key => env[`ROUNDS_${key}`] ?? env[key]
  const positive = (key, fallback) => {
    const parsed = Number(value(key) ?? fallback)
    if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new Error(`${key} must be a positive integer.`)
    return parsed
  }
  const roles = configuredJson(value('DEMO_ROLES_JSON'), defaultRoles.roles ?? defaultRoles, 'DEMO_ROLES_JSON')
  const templates = configuredJson(value('REPORT_TEMPLATES_JSON'), defaultTemplates.templates ?? defaultTemplates, 'REPORT_TEMPLATES_JSON')
  return {
    roles,
    templates,
    secureCookie: value('SECURE_COOKIE') === 'true',
    workspaceTtl: positive('WORKSPACE_TTL_SECONDS', 14 * 24 * 3600),
    maxAttachmentBytes: positive('MAX_ATTACHMENT_BYTES', 1_500_000),
    maxAudioBytes: positive('MAX_AUDIO_BYTES', 1_440_000),
    maxWorkspaceBytes: positive('MAX_WORKSPACE_BYTES', 300_000),
    maxInferenceCalls: positive('MAX_INFERENCE_CALLS', 40),
    autoHistorySummary: value('AUTO_HISTORY_SUMMARY') !== 'false',
    seedReportImages: value('SEED_REPORT_IMAGES') !== 'false',
    imageExtractionProvider: value('IMAGE_EXTRACTION_PROVIDER') ?? 'mock',
    aiProvider: value('AI_PROVIDER') ?? 'local',
    speechProvider: value('SPEECH_PROVIDER') ?? 'paste',
    seedDemo: value('SEED_DEMO') !== 'false',
  }
}

export const getConfig = loadConfig
