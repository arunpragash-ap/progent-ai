# Rounds OPD Scribe architecture

Rounds is a fictional-data demo for adult hypertension follow-up in a general medicine OPD. The workflow runs from patient registration and lab entry to a doctor-approved visit note and the next visit's briefing.

## Components

- The React/TypeScript SPA provides sign-in and four role workspaces. The same frontend runs locally and in AWS.
- The long-running Node.js container serves the frontend and API on one HTTPS origin. ECS Express Mode keeps at least one Fargate task running and routes business requests only after the readiness check. The API authenticates roles, scopes operations to the workspace, and reuses AWS clients initialized at process start.
- The local adapter stores workspace data on disk. The AWS adapter stores one bounded synthetic demo workspace per DynamoDB item and uses optimistic version checks. This gives atomic note approval, prescription approval, and audit event persistence in the demo. A production record system would use separate items and an explicit retention policy.
- Private S3 stores uploaded report PDFs and images. Three bundled fictional image fixtures use the same authorized preview route. The workspace stores attachment metadata and the associated patient and visit. AWS locates objects through server-generated keys, and the API checks authorization before opening a file.
- Amazon Transcribe Streaming converts a short recorded PCM clip to text. The first cut submits the clip when recording stops and does not retain audio. The transcript editor supports pasted text and a labeled synthetic fallback for local development.
- A Bedrock Converse adapter maps the transcript into a draft using a schema-bearing native tool definition. The backend parses the tool arguments without calling an external tool. It validates the shape and verifies source references before returning the editable draft. Local extraction is labeled as such.
- NVIDIA NIM can extract printed lab observations from an image through a server-only adapter. Results are suggestions for the lab form and require technician review. Fixture mode uses known mock values for bundled report images.
- For the pre-visit briefing, deterministic retrieval selects current results, pending tests, the last approved plan and relevant recent history. Bedrock can rank the selected sources through an explicit request. The API renders the stored facts for the selected IDs with dated links to their exact source records in the same page. Numerical values and charts come directly from stored observations. Step-by-step retrieval is in [Prompt and retrieval rules](prompts.md).

```mermaid
flowchart LR
    Browser["React and TypeScript browser"]
    Edge["ECS Express HTTPS load balancer"]
    API["Always-running Fargate task · React assets and Node API"]
    Records["DynamoDB workspace records"]
    Reports["Private S3 report attachments"]
    Voice["Amazon Transcribe Streaming"]
    Model["Amazon Bedrock Converse"]
    Local["Node HTTP server and local data directory"]

    Browser --> Edge
    Edge --> API
    API --> Records
    API --> Reports
    API --> Voice
    API --> Model
    Browser -. local mode .-> Local
```

## Folder structure

| Path | Responsibility |
|---|---|
| `frontend/` | React views, recording, charts and client API |
| `backend/` | HTTP contract, role enforcement, repositories and providers |
| `shared/` | Report and draft contracts, configuration and synthetic fixtures |
| `infra/` | AWS resources and deployment commands |
| `scripts/` | Validation, security checks and packaging |
| `docs/tasks/` | Implementation assignments and acceptance checks |

## Availability

The minimum task count is configurable and has a floor of one. The demo defaults to one running task, with a maximum of two. ECS replaces unhealthy tasks. A second baseline task reduces interruption risk during replacement. Task count and a live HTTP readiness check confirm the rollout. AI and transcription calls still have provider response time.

## Boundaries

An opaque workspace session survives demo role changes. The server derives workspace and role from the session and verifies that every supplied patient and visit ID belongs to the requested record. An admin creates demographics and new visits. The lab assistant saves measurements and attachments. The doctor reads clinical context and approves notes or prescriptions. The developer reads case-scoped synthetic audit events only.

The public demo uses fictional examples only. Treat report text, transcript text, and model output as untrusted data. Drug attributes missing from the current dictation stay blank until the doctor supplies them. The app displays lab-provided flags and reference intervals. It does not define clinical thresholds or interpret ECG and echo images.

See [API](api.md), [report catalog](reports.md), [sequence](sequence.md), [class diagram](class.md), and [workflow](flow.md).
