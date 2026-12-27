# API contract

All requests and responses use JSON unless noted. A server-owned cookie keeps the workspace across demo role changes. Every write additionally checks the authenticated role and target membership. Error responses have `{error: string}`. IDs are opaque strings. Role identifiers are `admin`, `lab`, `doctor`, and `developer`.

| Route | Request | Response |
|---|---|---|
| GET /api/config | — | `{roles: [{role,label,username,password}], templates, speechProvider, aiProvider, autoHistorySummary, imageExtractionProvider, limits: {attachmentBytes,audioBytes}}` |
| GET /api/session | — | `{role: string or null}` |
| POST /api/session | `{username,password}` | `{role}` and session cookie |
| DELETE /api/session | — | `{role:null}` retaining workspace through a new session |
| GET /api/patients | — | `{patients: Patient[]}` |
| POST /api/patients | `{name,dateOfBirth,sex}` | `{patient}` |
| PATCH /api/patients/:patientId | Same demographics | `{patient}` |
| GET /api/patients/:patientId | — | `{patient,visits,reports,notes,prescriptions,attachments}` |
| POST /api/patients/:patientId/visits | `{date,reason}` | `{visit}` |
| POST /api/visits/:visitId/reports | `{templateId,status,collectedAt,reportedAt,observations,attachmentId?,reportId?}` | `{report}` |
| POST /api/visits/:visitId/attachments | `{name,mime,base64}` | `{attachment}` |
| GET /api/attachments/:attachmentId | Optional query `inline=1` for PNG, JPEG, and WebP | Authorized file bytes or redirect |
| POST /api/visits/:visitId/extract-report | `{templateId,attachmentId}` or `{templateId,mime,base64}` | `{observations,provider}` suggestions for lab review |
| POST /api/visits/:visitId/transcribe | `{audioBase64}` with 16 kHz mono PCM | `{transcript}` |
| POST /api/visits/:visitId/brief | — | `{items:[{text,sourceId,kind,label,date,visitId}],provider}` |
| POST /api/visits/:visitId/drafts | `{rawTranscript,transcript,replacesDraftId?}` | `{draft}` |
| POST /api/drafts/:draftId/review | `{noteDecision,prescriptionDecision,note,prescriptions}` | `{draft,note?,prescriptions}` |
| GET /api/audit | — | `{events}` |

Records contain their relevant `id`, `patientId`, `visitId` and date or timestamp. A report observation is `{fieldId,value,unit,referenceRange,flag}`, with `normal`, `high`, `low`, `critical` or `unflagged` flags. Templates are `{id,label,version,fields:[{id,label,type,units,required,referenceRanges?}]}`. A draft contains `{id,patientId,visitId,rawTranscript,transcript,note,prescriptions,warnings,corrections?,provider,status}`. Note keys are `history`, `symptoms`, `findings`, `assessment`, `plan`, `followUp`. A wording suggestion is `{source,replacement}`. Prescription rows contain `medication`, `dose`, `route`, `frequency`, `duration`, `instructions`, `source`. Decisions are `approve` or `discard`. Report status is `pending` or `reported`. A reported result requires a report date. Sending an existing report ID updates that visit’s report and preserves the prior revision in audit. Audit events are `{id,at,role,action,patientId?,visitId?,details}`.

The extraction route is lab-role only. Attached sources must belong to the requested visit. Uploaded images are validated against their file signatures. Suggested values are checked against their report template and never persisted by the extraction route. The lab assistant must review and save through the existing reports endpoint.

When `replacesDraftId` is provided, the existing draft must be pending on the same visit. Storing its replacement marks the prior draft superseded in the same write. The audit keeps both generated versions, and only the replacement can be reviewed.
